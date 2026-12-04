import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show SelectableText;
import 'operation_channel.dart';

import 'account_workspace_registry.dart';
import 'app_model_access.dart';
import 'invitation_settings.dart';
import 'invitation_settings_panel.dart';
import 'managed_app.dart';
import 'model_access_controls.dart';
import 'plugin_model_catalog.dart' show appModelAllowed;
import 'plugin_model_service.dart';
import 'plugin_rewards.dart';
import 'reward_batch_action.dart';
import 'reward_banner.dart';
import 'ui_preferences.dart';
import 'workspace_controls.dart';
import 'workspace_page.dart';
import 'workspace_rows.dart';

enum ApplicationTab { accounts, models, settings }

typedef OpenApplication = void Function(ManagedApp app, ApplicationTab tab);

class WorkspaceApplications extends StatefulWidget {
  const WorkspaceApplications({
    super.key,
    required this.registry,
    required this.open,
    required this.add,
    required this.allAccounts,
    this.rewards,
    this.models,
  });
  final AccountWorkspaceRegistry registry;
  final OpenApplication open;
  final VoidCallback add, allAccounts;
  final PluginRewards? rewards;
  final PluginModelService? models;
  @override
  State<WorkspaceApplications> createState() => _WorkspaceApplicationsState();
}

class _WorkspaceApplicationsState extends State<WorkspaceApplications> {
  String query = '';
  int? tab;
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([widget.registry, widget.models]),
    builder: (context, _) {
      final apps =
          UiPreferencesScope.maybeOf(context)?.appOrder ?? ManagedApp.values;
      final saved = apps.where((a) => widget.registry.entriesFor(a).isNotEmpty);
      final selected = tab ?? (saved.isEmpty ? 1 : 0);
      final visible = (selected == 1 || query.isNotEmpty ? apps : saved).where(
        (a) => '${a.label} ${a.region}'.toLowerCase().contains(
          query.toLowerCase(),
        ),
      );
      return WorkspacePage(
        title: '应用',
        action: WorkspaceAction('添加账号', widget.add, primary: true),
        children: [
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
          LayoutBuilder(
            builder: (context, box) {
              final cols = box.maxWidth >= 900
                  ? 3
                  : box.maxWidth >= 420
                  ? 2
                  : 1;
              return Wrap(
                spacing: 12,
                children: [
                  for (final app in visible)
                    SizedBox(
                      width: (box.maxWidth - 12 * (cols - 1)) / cols,
                      child: _card(context, app),
                    ),
                ],
              );
            },
          ),
          if (visible.isEmpty) const Text('没有找到匹配的应用。'),
        ],
      );
    },
  );
  Widget _card(BuildContext context, ManagedApp app) {
    final members = widget.registry.entriesFor(app);
    final rules = widget.models?.routingSettings ?? const {};
    final directory = widget.models?.catalog.where((m) => m.official &&
        m.sourceProviders.any(app.nativeProviders.contains)).toList() ?? [];
    final opened = directory.where((m) => m.sourceProviders.any((provider) =>
        app.nativeProviders.contains(provider) && appModelAllowed(rules, provider, m.id))).length;
    final owner = widget.rewards?.accounts;
    final empty = appModelAccess(app.nativeProviders, owner?.providers ?? {},
        owner?.accounts ?? [], catalogReady: widget.models?.catalogReady ?? false,
        catalogFailed: widget.models?.catalogFailed ?? false);
    final scope = widget.rewards?.candidates
        .where((a) => app.nativeProviders.contains(a.provider))
        .map((a) => a.registration)
        .toSet();
    final manual = members
        .where((e) => e.rewardAction?.label == '完成官方验证')
        .firstOrNull;
    final client = members
        .where((e) => e.onActivate != null && e.activationEnabled)
        .toList();
    final task = manual != null
        ? WorkspaceAction(
            '完成官方验证',
            manual.rewardAction!.run,
            showRewardNotice: true,
          )
        : client.isNotEmpty
        ? WorkspaceAction(
            client.length == 1 ? '切换到此账号' : '选择客户端账号',
            client.length == 1
                ? client.single.onActivate
                : () => widget.open(app, ApplicationTab.accounts),
            link: true,
          )
        : scope != null && scope.isNotEmpty
        ? RewardBatchAction(
            rewards: widget.rewards!,
            scope: scope,
            label: '辅助签到',
            link: true,
          )
        : null;
    final title = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Image.asset(app.iconAsset, width: 38, height: 38),
        const SizedBox(width: 10),
        Flexible(
          child: FTappable(
            onPress: () => widget.open(app, ApplicationTab.accounts),
            builder: (ctx, _, _) => Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  app.navigationLabel,
                  style: ctx.theme.typography.body.lg.copyWith(
                    fontSize: 17,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                Text(app.region, style: ctx.theme.typography.body.xs),
              ],
            ),
          ),
        ),
      ],
    );
    return WorkspaceGroup(
      children: [
        LayoutBuilder(
          builder: (ctx, box) => box.maxWidth < 245
              ? Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [title, if (task != null) task],
                )
              : Row(
                  children: [
                    Expanded(child: title),
                    if (task != null)
                      Flexible(
                        child: Align(
                          alignment: Alignment.centerRight,
                          child: task,
                        ),
                      ),
                  ],
                ),
        ),
        const SizedBox(height: 14),
        Container(height: 1, color: context.theme.colors.border),
        const SizedBox(height: 6),
        Wrap(
          spacing: 4,
          alignment: WrapAlignment.spaceBetween,
          children: [
            WorkspaceAction(
              '${members.length} 个账号',
              () => widget.open(app, ApplicationTab.accounts),
              link: true,
            ),
            if (app.nativeProviders.isNotEmpty)
              WorkspaceAction(
                directory.isEmpty ? empty.summary : '开放模型 $opened',
                () => widget.open(app, ApplicationTab.models),
                link: true,
              ),
            WorkspaceAction(
              '应用设置',
              () => widget.open(app, ApplicationTab.settings),
              key: ValueKey('application-settings-${app.name}'),
              link: true,
            ),
          ],
        ),
      ],
    );
  }
}

Future<void> _openModelGuide(BuildContext context, Uri uri) async {
  try {
    await filesChannel.invokeMethod<void>('openExternalHTTPS', {'url': uri.toString()});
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

class ApplicationDetail extends StatelessWidget {
  const ApplicationDetail({
    super.key,
    required this.app,
    required this.tab,
    required this.onTab,
    required this.accountPanel,
    required this.add,
    required this.openModel,
    this.models,
    this.rewards,
    this.invitation,
    this.openRewards,
    this.addModelCredential,
  });
  final ManagedApp app;
  final ApplicationTab tab;
  final ValueChanged<ApplicationTab> onTab;
  final Widget accountPanel;
  final VoidCallback? openRewards;
  final ValueChanged<ModelCredentialMethod>? addModelCredential;
  final VoidCallback add;
  final ValueChanged<String> openModel;
  final PluginModelService? models;
  final PluginRewards? rewards;
  final InvitationSettings? invitation;
  @override
  Widget build(BuildContext context) {
    final service = models;
    final members = rewards?.accounts.accounts.where(
      (a) => app.nativeProviders.contains(a.provider),
    );
    final directory =
        service?.catalog
            .where(
              (m) =>
                  m.official &&
                  m.sourceProviders.any(app.nativeProviders.contains),
            )
            .toList() ??
        [];
    final empty = appModelAccess(app.nativeProviders, rewards?.accounts.providers ?? {},
        members ?? [], catalogReady: service?.catalogReady ?? false,
        catalogFailed: service?.catalogFailed ?? false);
    final credential = empty.credential;
    final guide = empty.guide;
    final modelAction = credential != null && addModelCredential != null
        ? WorkspaceAction('添加模型凭据', () => addModelCredential!(credential), link: true)
        : guide == null ? null : WorkspaceAction('查看上游插件', () => _openModelGuide(context, guide), link: true);
    final rules = service?.routingSettings ?? const {};
    final opened = directory
        .where(
          (m) => m.sourceProviders.any(
            (p) =>
                app.nativeProviders.contains(p) &&
                appModelAllowed(rules, p, m.id),
          ),
        )
        .length;
    return WorkspacePage(
      title: app.navigationLabel,
      subtitle: app.region,
      action: WorkspaceAction('添加账号', add, primary: true),
      children: [
        WorkspaceTabs(
          ['账号（${members?.length ?? 0}）', '开放模型', '应用设置'],
          tab.index,
          (i) => onTab(ApplicationTab.values[i]),
        ),
        if (tab == ApplicationTab.accounts &&
            members != null &&
            members.any(rewards!.supports))
          RewardBanner(
            rewards: rewards!,
            scope: members.map((a) => a.registration).toSet(),
            scopeLabel: '本应用辅助签到',
          ),
        if (tab == ApplicationTab.accounts && app.nativeProviders.isNotEmpty)
          WorkspaceList([
            WorkspaceRow(
              '开放模型',
              marker: const WorkspaceMarker(FLucideIcons.layers),
              subtitle: directory.isEmpty
                  ? empty.detail
                  : '已开放 $opened / ${directory.length} 个适配模型',
              end: directory.isEmpty ? modelAction : WorkspaceAction(
                '管理开放模型',
                () => onTab(ApplicationTab.models),
                link: true,
              ),
            ),
          ]),
        if (tab == ApplicationTab.accounts &&
            app == ManagedApp.zcode &&
            service != null)
          ApplicationFundingRule(service, openSettings: () => onTab(ApplicationTab.settings)),
        if (tab == ApplicationTab.accounts)
          WorkspaceSectionTitle(
            '此应用的账号',
            action: openRewards == null ? null : '辅助签到',
            onAction: openRewards,
          ),
        Offstage(offstage: tab != ApplicationTab.accounts, child: accountPanel),
        if (tab == ApplicationTab.models) ...[
          if (directory.isEmpty)
            WorkspaceList([WorkspaceRow(empty.summary, subtitle: empty.detail, end: modelAction)]),
          if (directory.isNotEmpty)
            WorkspaceList([
              for (final model in directory)
                WorkspaceRow(
                  model.name,
                  open: () => openModel(model.id),
                  end: Wrap(
                    children: [
                      for (final provider in model.sourceProviders.where(
                        app.nativeProviders.contains,
                      ))
                        ApplicationModelRule(service!, provider, model),
                    ],
                  ),
                ),
            ]),
        ],
        if (tab == ApplicationTab.settings) ...[
          if (app == ManagedApp.zcode && service != null)
            ApplicationFundingRule(service, openPolicy: () =>
                _openModelGuide(context, Uri.parse('https://zcode.z.ai/cn/docs/qa'))),
          if (app != ManagedApp.zcode && invitation == null)
            Text('${app.label} · ${app.region}'),
        ],
        if (invitation != null)
          Offstage(
            offstage: tab != ApplicationTab.settings,
            child: WorkspaceGroup(
              children: [
                InvitationSettingsPanel(
                  key: ValueKey(app),
                  settings: invitation!,
                ),
              ],
            ),
          ),
      ],
    );
  }
}
