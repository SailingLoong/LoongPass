import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'model_access_controls.dart';
import 'plugin_accounts.dart';
import 'plugin_model_accounts.dart' show modelSourceStatus;
import 'plugin_model_service.dart';
import 'workspace_rows.dart';

class AccountModelPermissions extends StatelessWidget {
  const AccountModelPermissions({
    super.key,
    required this.service,
    required this.account,
    this.openModel,
    required this.reauthorize,
    this.openAppModels,
  });
  final PluginModelService service;
  final PluginAccount account;
  final ValueChanged<String>? openModel;
  final VoidCallback reauthorize;
  final VoidCallback? openAppModels;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: service,
    builder: (ctx, _) {
      final grant = service.grants
          .where((g) => g.account.registration == account.registration)
          .firstOrNull;
      if (grant == null) return const Text('账号授权已变化。');
      final models = service.catalog.where(
        (m) =>
            m.official &&
            m.bindings.any(
              (b) => b.account.registration == account.registration,
            ),
      );
      final plan = account.plans
          .map((p) => p.name)
          .whereType<String>()
          .toSet()
          .join('、');
      final isZcode = account.provider == 'zcode';
      final gift = isZcode && service.giftOnlyForApp('zcode');
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          WorkspaceList([
            WorkspaceRow(
              '用于本机模型',
              marker: const WorkspaceMarker(FLucideIcons.keyRound),
              subtitle: grant.selectedModels != null && grant.enabled
                  ? '已允许此账号参与所选模型'
                  : grant.enabled
                  ? '已允许此账号提供模型'
                  : '尚未授权，可在下方逐个开通模型',
              end: AccountGrantAction(service, grant),
            ),
          ]),
          const WorkspaceSectionTitle('这个账号可用的额度'),
          WorkspaceList([
            WorkspaceRow(
              '官方已核实的权益',
              subtitle: plan.isNotEmpty ? plan : '尚无已核实的套餐资料',
              marker: const WorkspaceMarker(FLucideIcons.wallet),
            ),
          ]),
          if (isZcode) ...[
            ApplicationFundingRule(service, summary: true),
            WorkspaceList([
              WorkspaceRow(
                account.zcodeGiftOnly ? '此账号仅用赠送' : '此账号跟随应用',
                subtitle:
                    '当前生效 · ${gift || account.zcodeGiftOnly ? giftFundsLabel : personalFundsLabel}',
                marker: const WorkspaceMarker(FLucideIcons.userRound),
                end: AccountFundingChoice(service, account),
              ),
            ]),
          ],
          WorkspaceSectionTitle(
            '逐个模型的参与设置',
            action: openAppModels == null ? null : '查看应用开放范围',
            onAction: openAppModels,
          ),
          WorkspaceList([
            for (final m in models)
              Builder(
                builder: (ctx) {
                  final bindings = m.bindings
                      .where(
                        (b) => b.account.registration == account.registration,
                      )
                      .toList();
                  return WorkspaceRow(
                    m.name,
                    marker: const WorkspaceMarker(FLucideIcons.layers),
                    open: openModel == null ? null : () => openModel!(m.id),
                    subtitle: modelSourceStatus(m, bindings),
                    end: ModelAccountAction(
                      service,
                      m,
                      account,
                      onReauthorize: reauthorize,
                      key: ValueKey((account.registration, m.id)),
                    ),
                  );
                },
              ),
            if (models.isEmpty) const WorkspaceRow('暂无已核实的适配模型。'),
          ]),
        ],
      );
    },
  );
}
