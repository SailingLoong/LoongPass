import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'plugin_model_catalog.dart';
import 'plugin_model_service.dart';
import 'plugin_accounts.dart';
import 'managed_app.dart';
import 'workspace_controls.dart';
import 'workspace_rows.dart';

const giftFundsLabel = '仅用赠送额度（含 Start Plan）';
const personalFundsLabel = '赠送优先，可用已有个人 Plan';

class ApplicationModelRule extends StatelessWidget {
  const ApplicationModelRule(
    this.service,
    this.provider,
    this.model, {
    super.key,
  });
  final PluginModelService service;
  final String provider;
  final PluginModel model;
  @override
  Widget build(BuildContext context) {
    final allowed = model.bindings
        .firstWhere((b) => b.account.provider == provider)
        .appAllowsModel;
    final app = ManagedApp.forProvider(provider);
    final name = app == null
        ? provider
        : '${app.navigationLabel} · ${app.region}';
    return _PolicyButton(allowed ? '停止此应用提供' : '开放应用模型', (context) async {
      final ok = await confirmWorkspaceChange(
        context,
        '$name · ${model.name}',
        allowed
            ? '此应用所有账号都将停止提供 ${model.name}。'
            : '此应用已启用模型调用的适配账号可提供 ${model.name}，以后添加的账号也遵循此设置。',
        '保存应用范围',
      );
      if (ok) await service.setAppModel(provider, model.id, !allowed);
    }, link: allowed);
  }
}

class ApplicationFundingRule extends StatelessWidget {
  const ApplicationFundingRule(this.service, {super.key, this.summary = false});
  final PluginModelService service;
  final bool summary;
  @override
  Widget build(BuildContext context) {
    final gift = service.giftOnlyForApp('zcode');
    final members = service.grants
        .map((g) => g.account)
        .where((a) => a.provider == 'zcode')
        .toList();
    Future<void> apply(BuildContext context) async {
      final follow = members
          .where((a) => !a.zcodeGiftOnly)
          .map((a) => a.label)
          .join('、');
      final limited = members
          .where((a) => a.zcodeGiftOnly)
          .map((a) => a.label)
          .join('、');
      if (await confirmWorkspaceChange(
        context,
        gift ? personalFundsLabel : giftFundsLabel,
        '跟随应用：${follow.isEmpty ? '暂无' : follow}。单独限用赠送：${limited.isEmpty ? '暂无' : limited}。'
            '${gift ? '赠送额度耗尽后可消耗已经持有的个人套餐。' : '仅允许原生赠送路线。'}',
        '保存额度范围',
      )) {
        await service.setAppGiftOnly(!gift);
      }
    }

    if (summary)
      return WorkspaceList([
        WorkspaceRow(
          '模型调用可用额度',
          subtitle: gift ? giftFundsLabel : personalFundsLabel,
          marker: const WorkspaceMarker(FLucideIcons.wallet),
          end: _PolicyButton('调整范围', apply),
        ),
      ]);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const WorkspaceSectionTitle('模型调用可用额度'),
        WorkspaceList([
          for (final option in [true, false])
            WorkspaceRow(
              option ? giftFundsLabel : personalFundsLabel,
              subtitle: option
                  ? '仅允许官方赠送权益，包括 Start Plan 和活动额度。'
                  : '赠送用尽后，跟随应用的账号可回退到已核实的个人 Plan。',
              marker: WorkspaceMarker(
                option ? FLucideIcons.calendarCheck : FLucideIcons.wallet,
              ),
              end: gift == option
                  ? const WorkspacePill('当前规则', good: true)
                  : _PolicyButton('采用此范围', apply),
            ),
        ]),
        const WorkspaceSectionTitle('对账号的影响'),
        WorkspaceList([
          for (final a in members)
            WorkspaceRow(
              a.label,
              subtitle: a.zcodeGiftOnly ? '此账号单独限用赠送' : '跟随应用规则',
              marker: Image.asset(
                ManagedApp.zcode.iconAsset,
                width: 24,
                height: 24,
              ),
              end: Wrap(
                spacing: 6,
                children: [
                  WorkspacePill(
                    gift || a.zcodeGiftOnly
                        ? giftFundsLabel
                        : personalFundsLabel,
                  ),
                  AccountFundingChoice(service, a),
                ],
              ),
            ),
          if (members.isEmpty) const WorkspaceRow('尚未保存 ZCode 账号。'),
        ]),
      ],
    );
  }
}

class AccountGrantAction extends StatelessWidget {
  const AccountGrantAction(this.service, this.grant, {super.key});
  final PluginModelService service;
  final PluginModelGrant grant;
  @override
  Widget build(BuildContext context) {
    if (grant.authorizationRequired && !grant.enabled)
      return const WorkspacePill('需要重新授权');
    final a = grant.account;
    return _PolicyButton(grant.enabled ? '停用模型调用' : '启用模型调用', (ctx) async {
      if (await confirmWorkspaceChange(
        ctx,
        grant.enabled ? '关闭本机模型权限' : '开放账号模型权限',
        grant.enabled
            ? '${a.label} 将暂停提供模型。'
            : '${a.label} 将按应用允许范围提供当前及以后适配的模型。',
        '确认',
      )) {
        await service.enableRegistrations({a.registration}, !grant.enabled);
      }
    });
  }
}

class AccountFundingChoice extends StatelessWidget {
  const AccountFundingChoice(this.service, this.account, {super.key});
  final PluginModelService service;
  final PluginAccount account;
  @override
  Widget build(BuildContext context) => _PolicyButton(
    account.zcodeGiftOnly ? '改用应用额度规则' : '此账号仅用赠送',
    (ctx) async {
      if (account.zcodeGiftOnly &&
          !service.giftOnlyForApp('zcode') &&
          !await confirmWorkspaceChange(
            ctx,
            '${account.label} 跟随应用',
            '赠送额度耗尽后可消耗已持有的个人套餐。',
            '跟随应用',
          ))
        return;
      await service.accounts.setZcodeGiftOnly(account, !account.zcodeGiftOnly);
    },
    link: true,
  );
}

class _PolicyButton extends StatefulWidget {
  const _PolicyButton(this.label, this.action, {this.link = false});
  final bool link;
  final String label;
  final Future<void> Function(BuildContext) action;
  @override
  State<_PolicyButton> createState() => _PolicyButtonState();
}

class _PolicyButtonState extends State<_PolicyButton> {
  bool busy = false, failed = false;
  Future<void> run() async {
    if (busy) return;
    setState(() {
      busy = true;
      failed = false;
    });
    try {
      await widget.action(context);
    } catch (_) {
      if (mounted) setState(() => failed = true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => WorkspaceAction(
    failed ? '保存失败，重试' : widget.label,
    busy ? null : run,
    link: widget.link,
  );
}
