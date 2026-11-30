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
    final allowed = service.allowsModel(provider, model.id);
    final accounts = {
      for (final b in model.bindings)
        if (b.account.provider == provider) b.account.label,
    };
    final name = ManagedApp.forProvider(provider)?.label ?? provider;
    return _PolicyButton(allowed ? '停止此应用提供' : '开放应用模型', (context) async {
      final ok = await confirmWorkspaceChange(
        context,
        '$name · ${model.name}',
        '${allowed ? '停止后' : '开放后'}将影响此应用的 ${accounts.length} 个适配账号：${accounts.join('、')}。',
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
    return _PolicyButton(grant.enabled ? '关闭权限' : '开放账号权限', (ctx) async {
      if (await confirmWorkspaceChange(
        ctx,
        grant.enabled ? '关闭本机模型权限' : '开放账号模型权限',
        grant.enabled
            ? '${a.label} 将暂停提供模型。'
            : grant.selectedModels != null
            ? '${a.label} 将恢复已选的模型。'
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
    account.zcodeGiftOnly ? '改为跟随应用' : '此账号仅用赠送',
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

class ModelAccountAction extends StatefulWidget {
  const ModelAccountAction(
    this.service,
    this.model,
    this.account, {
    super.key,
    this.onAccount,
    this.onReauthorize,
  });
  final PluginModelService service;
  final PluginModel model;
  final PluginAccount account;
  final VoidCallback? onAccount, onReauthorize;
  @override
  State<ModelAccountAction> createState() => _ModelAccountActionState();
}

class _ModelAccountActionState extends State<ModelAccountAction> {
  bool? undo;
  Future<void> Function()? reverse;
  bool busy = false, failed = false;
  Future<void> change(bool current, bool next, {bool reversing = false}) async {
    if (busy) return;
    setState(() {
      busy = true;
      failed = false;
    });
    try {
      if (reversing) {
        await reverse!();
        reverse = null;
      } else {
        reverse = await widget.service.setSourceParticipation(
          widget.model.id,
          widget.account.registration,
          next,
        );
      }
      if (mounted) setState(() => undo = reversing ? null : current);
    } catch (_) {
      if (mounted) setState(() => failed = true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final sources = widget.model.bindings.where(
      (b) => b.account.registration == widget.account.registration,
    );
    if (sources.isEmpty) return const Text('账号已变更');
    final b = sources.first;
    if (b.grant.authorizationRequired)
      return WorkspaceAction(
        widget.onReauthorize == null ? '查看账号' : '重新授权',
        widget.onReauthorize ?? widget.onAccount,
      );
    if (!b.appAllowsModel)
      return ApplicationModelRule(
        widget.service,
        b.account.provider,
        widget.model,
      );
    if (!sources.any((b) => b.fundingAllowed)) {
      if (widget.service.giftOnlyForApp('zcode'))
        return WorkspaceAction(
          '调整应用额度范围',
          () => showFDialog<void>(
            context: context,
            builder: (ctx, style, animation) => FDialog(
              animation: animation,
              builder: (ctx, _) => SingleChildScrollView(
                padding: const EdgeInsets.all(20),
                child: ListenableBuilder(
                  listenable: widget.service,
                  builder: (ctx, _) => ApplicationFundingRule(widget.service),
                ),
              ),
            ),
          ),
        );
      return AccountFundingChoice(widget.service, widget.account);
    }
    if (!sources.any(
      (b) =>
          b.status != ModelQuotaStatus.exhausted &&
          b.status != ModelQuotaStatus.expired,
    ))
      return WorkspaceAction('查看权益', widget.onAccount);
    final active = b.grant.enabled && b.participates;
    return Wrap(
      spacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        WorkspaceAction(
          busy
              ? '保存中…'
              : failed
              ? '保存失败，重试'
              : active
              ? '暂停参与'
              : b.grant.enabled
              ? '恢复参与'
              : '开通此模型',
          busy ? null : () => change(active, !active),
          primary: !active && !b.grant.enabled,
          link: active,
        ),
        if (undo != null && undo != active)
          WorkspaceAction(
            '撤销',
            busy ? null : () => change(active, undo!, reversing: true),
            link: true,
          ),
      ],
    );
  }
}
