import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'managed_app.dart';
import 'model_access_controls.dart';
import 'model_plan_quota.dart';
import 'model_workspace_view_model.dart';
import 'plugin_accounts.dart';
import 'plugin_credit_balance.dart';
import 'plugin_model_catalog.dart';
import 'workspace_controls.dart';
import 'workspace_rows.dart';

String modelSourceName(String provider) {
  final app = ManagedApp.forProvider(provider);
  return app == null ? provider : '${app.navigationLabel} · ${app.region}';
}

String modelExpiryText(PluginModelBinding binding) {
  final expiry = binding.expiry;
  if (expiry == null) return '额度到期时间未知';
  final at = expiry.at.toLocal().toString().substring(0, 16);
  final amount = expiry.amount;
  return '${amount == null ? '' : '${amount.amount} ${amount.unit} · '}$at 到期';
}

String _remaining(PluginModelBinding binding) {
  final values = <String>[];
  final windows = binding.quota.windows
      .where((w) => w['aside'] != true)
      .toList();
  for (final window in windows) {
    final amount = pluginWindowRemaining(window);
    final name = windows.length > 1 ? '${window['name'] ?? '额度'} ' : '';
    if (amount != null) {
      values.add('$name$amount ${pluginWindowBalance(window)?.unit ?? '单位未知'}');
    } else if (window['used'] is num) {
      values.add('${name}已用 ${window['used']}%');
    }
  }
  return values.isEmpty ? '未知' : values.join('\n');
}

String modelSourceStatus(PluginModel model, List<PluginModelBinding> bindings) {
  final binding = bindings.first;
  return binding.grant.authorizationRequired
      ? '需要重新授权'
      : !binding.appAllowsModel
      ? '应用未开放此模型'
      : !bindings.any((b) => b.fundingAllowed)
      ? '额度范围受限'
      : !binding.grant.enabled
      ? '未开放模型权限'
      : !binding.participates
      ? '已暂停参与'
      : !model.published
      ? '模型未发布'
      : !bindings.any((b) => b.available)
      ? '额度已用完或过期'
      : bindings.every((b) => b.status == ModelQuotaStatus.unknown)
      ? '可提供 · 额度待核实'
      : '可提供';
}

class PluginModelAccounts extends StatefulWidget {
  const PluginModelAccounts({
    super.key,
    required this.model,
    required this.vm,
    this.onOpenAccount,
    this.onReauthorize,
    this.plan,
  });
  final PluginModel model;
  final AccountPlan? plan;
  final ModelWorkspaceViewModel vm;
  final ValueChanged<PluginAccount>? onOpenAccount, onReauthorize;
  @override
  State<PluginModelAccounts> createState() => _PluginModelAccountsState();
}

class _PluginModelAccountsState extends State<PluginModelAccounts> {
  final _expanded = <String>{};
  // Keep the row under the pointer when an edit changes routing priority.
  late final _accountOrder = _sourceKeys;
  Iterable<PluginModelBinding> get _bindings => widget.plan == null
      ? widget.model.bindings
      : modelPlans(widget.model)[widget.plan] ?? const [];
  Set<String> get _sourceKeys => {
    for (final binding in _bindings) binding.account.key,
  };

  @override
  void didUpdateWidget(PluginModelAccounts oldWidget) {
    super.didUpdateWidget(oldWidget);
    final keys = _sourceKeys;
    _accountOrder
      ..retainAll(keys)
      ..addAll(keys);
    _expanded.retainAll(keys);
  }

  @override
  Widget build(BuildContext context) => WorkspaceList([
    for (final key in _accountOrder)
      _account(context, _bindings.where((b) => b.account.key == key).toList()),
    if (_accountOrder.isEmpty) const WorkspaceRow('模型目录暂未提供适配账号。'),
  ]);

  Widget _account(BuildContext context, List<PluginModelBinding> bindings) {
    final binding = bindings.first, account = binding.account;
    final muted = context.theme.typography.body.xs.copyWith(
      color: context.theme.colors.mutedForeground,
    );
    final vm = widget.vm;
    final openAccount = widget.onOpenAccount == null
        ? null
        : () => widget.onOpenAccount!(account);
    final status = modelSourceStatus(widget.model, bindings);
    final app = ManagedApp.forProvider(account.provider);
    final expanded = _expanded.contains(account.key);
    final best = bindings.firstWhere((b) => b.available, orElse: () => binding);
    return Column(
      key: ValueKey(account.key),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        WorkspaceRow(
          account.label,
          open: openAccount,
          marker: app == null
              ? const WorkspaceMarker(FLucideIcons.user)
              : Image.asset(app.iconAsset, width: 30, height: 30),
          subtitle: [
            modelSourceName(account.provider),
            ?account.plan.name,
            '剩余 ${_remaining(best)}',
          ].join(' · '),
          end: Wrap(
            spacing: 5,
            runSpacing: 3,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              WorkspacePill(status, good: bindings.any((b) => b.available)),
              ModelAccountAction(
                vm.service,
                widget.model,
                account,
                key: ValueKey((widget.model.id, account.registration)),
                onAccount: openAccount,
                onReauthorize: widget.onReauthorize == null
                    ? null
                    : () => widget.onReauthorize!(account),
              ),
              WorkspaceAction(
                expanded ? '收起' : '来源详情',
                () => setState(() {
                  expanded
                      ? _expanded.remove(account.key)
                      : _expanded.add(account.key);
                }),
                link: true,
              ),
            ],
          ),
        ),
        if (vm.error case final error? when error.accountKey == account.key)
          Semantics(
            liveRegion: true,
            child: Text(
              error.message,
              style: muted.copyWith(color: context.theme.colors.destructive),
            ),
          ),
        if (expanded)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final b in bindings)
                  Text(
                    [
                      b.nativeId,
                      modelExpiryText(b),
                      if (account.provider == 'zcode')
                        b.giftOnly ? '仅赠送' : '赠送优先，可转套餐',
                    ].join(' · '),
                    style: muted,
                  ),
                Text(
                  account.queriedAt == null
                      ? '额度尚无成功查询记录'
                      : '额度查询于 ${account.queriedAt!.toLocal().toString().substring(0, 16)}',
                  style: muted,
                ),
              ],
            ),
          ),
      ],
    );
  }
}
