import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show SelectableText;

import 'operation_channel.dart';

import 'account_workspace_registry.dart';
import 'account_table_entry.dart' show accountDate, accountTime;
import 'app_model_access.dart';
import 'invitation_settings.dart';
import 'invitation_settings_panel.dart';
import 'managed_app.dart';
import 'model_access_controls.dart';
import 'plugin_model_catalog.dart' show PluginModel, appModelAllowed;
import 'plugin_model_service.dart';
import 'plugin_rewards.dart';
import 'reward_batch_action.dart';
import 'application_account_table.dart';
import 'application_quota.dart';
import 'application_quota_view.dart';
import 'codex_accounts.dart';
import 'desktop_theme.dart';
import 'plugin_accounts.dart';
import 'personal_plan_schedule.dart';
import 'ui_preferences.dart';
import 'workspace_controls.dart';
import 'workspace_page.dart';
import 'workspace_rows.dart';

part 'application_detail.dart';

enum ApplicationTab { accounts, models, settings }

typedef OpenApplication = void Function(ManagedApp app, ApplicationTab tab);

class WorkspaceApplications extends StatefulWidget {
  const WorkspaceApplications({
    super.key,
    required this.registry,
    required this.open,
    required this.add,
    required this.addForApp,
    required this.openAccount,
    required this.allAccounts,
    this.rewards,
    this.models,
  });
  final AccountWorkspaceRegistry registry;
  final OpenApplication open;
  final VoidCallback add, allAccounts;
  final ValueChanged<ManagedApp> addForApp;
  final ValueChanged<PluginAccount> openAccount;
  final PluginRewards? rewards;
  final PluginModelService? models;
  @override
  State<WorkspaceApplications> createState() => _WorkspaceApplicationsState();
}

class _WorkspaceApplicationsState extends State<WorkspaceApplications> {
  String query = '';
  int? tab;
  PluginAccounts? get owner =>
      widget.rewards?.accounts ?? widget.models?.accounts;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([widget.registry, widget.models, owner]),
    builder: (context, _) {
      final apps =
          UiPreferencesScope.maybeOf(context)?.appOrder ?? ManagedApp.values;
      final accounts = owner?.accounts ?? const <PluginAccount>[];
      final history = owner?.expiryHistory ?? const [];
      final now = DateTime.now();
      final rules = widget.models?.routingSettings ?? const {};
      final catalog = widget.models?.catalog ?? const <PluginModel>[];
      final candidates = widget.rewards?.candidates ?? const <PluginAccount>[];
      final counts = {
        for (final app in apps)
          app: app == ManagedApp.codex || owner == null
              ? widget.registry.entriesFor(app).length
              : accounts
                    .where((a) => app.nativeProviders.contains(a.provider))
                    .length,
      };
      final saved = apps.where((a) => counts[a]! > 0).toList();
      final selected = saved.isEmpty ? 1 : tab ?? 0;
      final visible = (selected == 1 || query.isNotEmpty ? apps : saved)
          .where(
            (a) => '${a.label} ${a.region}'.toLowerCase().contains(
              query.toLowerCase(),
            ),
          )
          .toList();
      return WorkspacePage(
        title: '应用',
        action: WorkspaceAction('添加账号', widget.add, primary: true),
        children: [
          if (saved.isNotEmpty && saved.length < apps.length)
            WorkspaceTabs(
              ['已添加（${saved.length}）', '全部应用（${apps.length}）'],
              selected,
              (i) => setState(() => tab = i),
            ),
          Row(
            children: [
              Expanded(
                child: WorkspaceSearchField(
                  '搜索应用或地区',
                  (v) => setState(() => query = v.trim()),
                ),
              ),
              WorkspaceAction('全部账号', widget.allAccounts, link: true),
            ],
          ),
          const SizedBox(height: 12),
          if (visible.isEmpty)
            const Text('没有找到匹配的应用。')
          else
            LayoutBuilder(
              builder: (context, box) {
                final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
                final wide = box.maxWidth >= 735 * scale;
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (wide) _headings(context),
                    for (final app in visible)
                      _row(
                        context,
                        app,
                        wide: wide,
                        count: counts[app]!,
                        quota: ApplicationQuota(app, accounts, history, now),
                        catalog: catalog,
                        rules: rules,
                        scope: {
                          for (final a in candidates)
                            if (app.nativeProviders.contains(a.provider))
                              a.registration,
                        },
                      ),
                  ],
                );
              },
            ),
        ],
      );
    },
  );

  Widget _columns(Widget app, Widget counts, Widget metrics, Widget actions) =>
      Row(
        children: [
          Expanded(flex: 20, child: app),
          Expanded(flex: 12, child: counts),
          Expanded(flex: 46, child: metrics),
          Expanded(
            flex: 22,
            child: Align(alignment: Alignment.centerRight, child: actions),
          ),
        ],
      );

  Widget _headings(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
    decoration: BoxDecoration(
      color: context.theme.colors.muted,
      borderRadius: context.theme.style.borderRadius.sm,
    ),
    child: DefaultTextStyle(
      style: context.theme.typography.body.xs.copyWith(
        color: context.theme.colors.mutedForeground,
      ),
      child: _columns(
        const Text('应用 / 地区'),
        const Text('账号 / 模型'),
        Row(
          children: [
            for (final label in ApplicationMetrics.headings)
              Expanded(child: Text(label)),
          ],
        ),
        const Padding(padding: EdgeInsets.only(right: 5), child: Text('操作')),
      ),
    ),
  );

  Widget _row(
    BuildContext context,
    ManagedApp app, {
    required bool wide,
    required int count,
    required ApplicationQuota quota,
    required List<PluginModel> catalog,
    required Map rules,
    required Set<AccountRegistration> scope,
  }) {
    final members = widget.registry.entriesFor(app);
    final colors = context.theme.colors;
    final body = context.theme.typography.body;
    final note = body.xs.copyWith(color: colors.mutedForeground);
    void accounts() => widget.open(app, ApplicationTab.accounts);
    Widget link(String key, VoidCallback onPress, Widget child) =>
        WorkspaceCell(
          key: ValueKey('application-$key-${app.name}'),
          onPress: onPress,
          child: child,
        );
    final title = link(
      'open',
      accounts,
      Row(
        children: [
          Image.asset(
            app.iconAsset,
            width: 32,
            height: 32,
            excludeFromSemantics: true,
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  app.navigationLabel,
                  style: body.sm.copyWith(
                    fontWeight: FontWeight.w600,
                    fontSize: 15,
                  ),
                ),
                Text(app.region, style: note),
              ],
            ),
          ),
        ],
      ),
    );
    final directory = catalog
        .where(
          (m) =>
              m.official && m.sourceProviders.any(app.nativeProviders.contains),
        )
        .toList();
    final opened = directory
        .where(
          (m) => m.sourceProviders.any(
            (provider) =>
                app.nativeProviders.contains(provider) &&
                appModelAllowed(rules, provider, m.id),
          ),
        )
        .length;
    final counts = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        link('accounts', accounts, Text('$count 个账号', style: body.sm)),
        if (app.nativeProviders.isNotEmpty && count > 0)
          link(
            'models',
            () => widget.open(app, ApplicationTab.models),
            Text(
              directory.isNotEmpty
                  ? '开放模型 $opened'
                  : appModelAccess(
                      app.nativeProviders,
                      quota.balances.keys,
                      catalogReady: widget.models?.catalogReady ?? false,
                      catalogFailed: widget.models?.catalogFailed ?? false,
                    ).summary,
              style: body.xs.copyWith(color: context.desktopPalette.brand),
            ),
          ),
      ],
    );

    final source = owner;
    final local = members.where((m) => m.highlightStatus).firstOrNull;
    final metrics = app == ManagedApp.codex && count > 0
        ? link(
            'login',
            accounts,
            Text(
              local == null
                  ? '仅管理官方账号'
                  : '本机登录记录 · ${local.label}${local.plan == null ? '' : ' · ${local.plan}'}',
              style: note,
            ),
          )
        : source != null && quota.show
        ? ApplicationMetrics(
            quota,
            (metric) => showApplicationQuota(
              context,
              metric,
              updates: source,
              read: () => ApplicationQuota(
                app,
                source.accounts,
                source.expiryHistory,
                DateTime.now(),
              ),
              openAccount: widget.openAccount,
            ),
            overview: true,
            showLabels: !wide,
          )
        : Text(count == 0 ? '尚未添加账号' : '暂无额度记录', style: note);
    final actions = _actions(app, scope, empty: count == 0);
    return Container(
      key: ValueKey('application-row-${app.name}'),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: colors.border)),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
      child: wide
          ? _columns(title, counts, metrics, actions)
          : LayoutBuilder(
              builder: (context, box) {
                final small =
                    box.maxWidth <
                    440 * MediaQuery.textScalerOf(context).scale(14) / 14;
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(flex: 3, child: title),
                        Expanded(flex: 2, child: counts),
                        if (!small)
                          Flexible(
                            flex: 4,
                            child: Align(
                              alignment: Alignment.centerRight,
                              child: actions,
                            ),
                          ),
                      ],
                    ),
                    if (count > 0) ...[const SizedBox(height: 8), metrics],
                    if (small)
                      Align(alignment: Alignment.centerRight, child: actions),
                  ],
                );
              },
            ),
    );
  }

  Widget _actions(
    ManagedApp app,
    Set<AccountRegistration> scope, {
    required bool empty,
  }) {
    final members = widget.registry.entriesFor(app);
    final manual = members
        .where((e) => e.rewardAction?.label == '完成官方验证')
        .firstOrNull;
    final attention = members.where((e) => e.resolution != null).length;
    final clients = members
        .where(
          (e) =>
              e.onActivate != null &&
              e.activationEnabled &&
              !(app == ManagedApp.codex && e.highlightStatus),
        )
        .toList();
    Widget icon(
      String key,
      String label,
      IconData glyph,
      VoidCallback onPress,
    ) {
      final tip = '${app.navigationLabel} · ${app.region} · $label';
      return FTooltip(
        tipBuilder: (_, _) => Text(tip),
        child: Semantics(
          label: tip,
          child: FButton.icon(
            key: ValueKey('application-$key-${app.name}'),
            size: FButtonSizeVariant.sm,
            variant: FButtonVariant.ghost,
            onPress: onPress,
            child: Icon(glyph, size: 16),
          ),
        ),
      );
    }

    return Wrap(
      alignment: WrapAlignment.end,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (manual != null)
          WorkspaceAction(
            '完成官方验证',
            manual.rewardAction!.run,
            link: true,
            showRewardNotice: true,
          )
        else if (scope.isNotEmpty)
          RewardBatchAction(
            rewards: widget.rewards!,
            scope: scope,
            label: '辅助签到',
            link: true,
          )
        else if (clients.isNotEmpty)
          WorkspaceAction(
            members.length == 1 ? '切换到此账号' : '选择客户端账号',
            members.length == 1
                ? clients.single.onActivate
                : () => widget.open(app, ApplicationTab.accounts),
            link: true,
          )
        else if (attention > 0)
          WorkspaceAction(
            '处理账号（$attention）',
            () => widget.open(app, ApplicationTab.accounts),
            link: true,
          )
        else if (empty)
          WorkspaceAction('添加首个账号', () => widget.addForApp(app), link: true)
        else
          icon(
            'add',
            '添加账号',
            FLucideIcons.userRoundPlus,
            () => widget.addForApp(app),
          ),
        icon(
          'settings',
          '应用设置',
          FLucideIcons.slidersHorizontal,
          () => widget.open(app, ApplicationTab.settings),
        ),
      ],
    );
  }
}

Future<void> _openModelGuide(BuildContext context, Uri uri) async {
  try {
    await filesChannel.invokeMethod<void>('openExternalHTTPS', {
      'url': uri.toString(),
    });
  } catch (_) {
    if (!context.mounted) return;
    await showFDialog<void>(
      context: context,
      builder: (context, style, animation) => FDialog(
        animation: animation,
        builder: (ctx, _) => Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('可复制此链接查看说明'),
              SelectableText(uri.toString()),
              WorkspaceAction('完成', () => Navigator.pop(ctx)),
            ],
          ),
        ),
      ),
    );
  }
}
