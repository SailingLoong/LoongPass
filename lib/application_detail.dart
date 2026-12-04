part of 'workspace_applications.dart';

class ApplicationDetail extends StatefulWidget {
  const ApplicationDetail({
    super.key,
    required this.app,
    required this.tab,
    required this.onTab,
    required this.accountPanel,
    required this.add,
    required this.openModel,
    this.models,
    this.codex,
    this.openAccount,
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
  final CodexAccounts? codex;
  final ValueChanged<PluginAccount>? openAccount;
  final PluginRewards? rewards;
  final InvitationSettings? invitation;
  @override
  State<ApplicationDetail> createState() => _ApplicationDetailState();
}

class _ApplicationDetailState extends State<ApplicationDetail> {
  String? _filter;
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([
      ?widget.rewards?.accounts,
      ?widget.models,
      ?widget.codex,
    ]),
    builder: (context, _) => _page(context),
  );

  Widget _page(BuildContext context) {
    final app = widget.app,
        service = widget.models,
        owner = widget.rewards?.accounts ?? service?.accounts,
        codex = widget.codex;
    final members =
        owner?.accounts
            .where((a) => app.nativeProviders.contains(a.provider))
            .toList() ??
        <PluginAccount>[];
    final directory =
        service?.catalog
            .where(
              (m) =>
                  m.official &&
                  m.sourceProviders.any(app.nativeProviders.contains),
            )
            .toList() ??
        [];
    final usable = {
      for (final m in directory)
        m.id: {
          for (final b in m.bindings)
            if (b.available && app.nativeProviders.contains(b.account.provider))
              b.account.key,
        },
    }..removeWhere((_, keys) => keys.isEmpty);
    final empty = appModelAccess(
      app.nativeProviders,
      owner?.providers ?? {},
      members,
      catalogReady: service?.catalogReady ?? false,
      catalogFailed: service?.catalogFailed ?? false,
    );
    final credential = empty.credential, guide = empty.guide;
    final modelAction = credential != null && widget.addModelCredential != null
        ? WorkspaceAction(
            '添加模型凭据',
            () => widget.addModelCredential!(credential),
            link: true,
          )
        : guide != null
        ? WorkspaceAction(
            '查看上游插件',
            () => _openModelGuide(context, guide),
            link: true,
          )
        : null;
    final count = codex?.snapshot.accounts.length ?? members.length;
    final knownEmpty =
        count == 0 &&
        (codex?.hasSnapshot == true ||
            (app != ManagedApp.codex && owner?.catalogReady == true));
    final modelsTab =
        app != ManagedApp.codex &&
        (directory.isNotEmpty ||
            app.nativeProviders.any((id) {
              final provider = owner?.providers[id];
              return provider != null &&
                  !{
                    'wallet',
                    'external',
                  }.contains((provider['modelAccess'] as Map?)?['type']);
            }));
    final settings =
        app == ManagedApp.zcode ||
        widget.invitation != null ||
        directory.isNotEmpty ||
        guide != null ||
        (service != null && members.isNotEmpty) ||
        codex != null;
    final hasMetrics =
        owner != null && members.isNotEmpty && app != ManagedApp.codex;
    ApplicationQuota read() => ApplicationQuota(
      app,
      owner?.accounts ?? [],
      owner?.expiryHistory ?? [],
      DateTime.now(),
    );
    final quota = hasMetrics ? read() : null;
    final observations =
        members.map((a) => a.balanceObservedAt).whereType<DateTime>().toList()
          ..sort();
    final observed = app == ManagedApp.codex
        ? codex?.snapshot.observedAt
        : observations.lastOrNull;
    void showModelAccounts(String id) {
      setState(() => _filter = id);
      widget.onTab(ApplicationTab.accounts);
    }

    final activeFilter = usable.containsKey(_filter) ? _filter : null;
    final issue = members
        .where(
          (a) =>
              !a.active ||
              a.error == 'authorization_required' ||
              a.usage?['signIn'] == 'expired',
        )
        .firstOrNull;
    final scope = members.map((a) => a.registration).toSet();
    final candidates = widget.rewards?.candidatesFor(scope) ?? [];
    final actions = <Widget>[
      if (codex != null)
        WorkspaceAction(
          '导入当前登录',
          codex.canMutate ? codex.importCurrent : null,
          key: const Key('codex-import'),
        ),
      if (!knownEmpty)
        WorkspaceAction(
          '添加账号',
          codex != null && !codex.canMutate ? null : widget.add,
        ),
      if (settings && widget.tab != ApplicationTab.settings)
        Semantics(
          label: '应用设置',
          child: FButton.icon(
            key: ValueKey('app-settings-${app.name}'),
            size: FButtonSizeVariant.sm,
            variant: FButtonVariant.outline,
            onPress: () => widget.onTab(ApplicationTab.settings),
            child: const Icon(FLucideIcons.slidersHorizontal, size: 16),
          ),
        ),
    ];
    return WorkspacePage(
      title: app.navigationLabel,
      heading: ApplicationHomeHeader(
        app: app,
        actions: actions,
        quota: quota,
        onMetric: (m) => showApplicationQuota(
          context,
          m,
          updates: owner!,
          read: read,
          openAccount: widget.openAccount,
        ),
      ),
      children: [
        if (widget.tab != ApplicationTab.accounts &&
            (!modelsTab || widget.tab == ApplicationTab.settings))
          Align(
            alignment: Alignment.centerLeft,
            child: WorkspaceAction(
              '返回账号列表',
              () => widget.onTab(ApplicationTab.accounts),
              link: true,
            ),
          ),
        if (widget.tab != ApplicationTab.settings &&
            (modelsTab || widget.tab == ApplicationTab.models) &&
            !knownEmpty)
          WorkspaceTabs(
            ['账号（$count）', '可用模型（${usable.length}）'],
            widget.tab == ApplicationTab.models ? 1 : 0,
            (i) {
              setState(() => _filter = null);
              widget.onTab(
                i == 0 ? ApplicationTab.accounts : ApplicationTab.models,
              );
            },
          )
        else if (widget.tab == ApplicationTab.accounts && !knownEmpty)
          WorkspaceSectionTitle('账号（$count）'),
        if (widget.tab == ApplicationTab.accounts &&
            app == ManagedApp.zcode &&
            members.isEmpty &&
            service?.personalPlanSchedule?.mode == PersonalPlanMode.daily)
          Text(
            accountFundsLabel(service),
            style: context.theme.typography.body.sm,
          ),
        if (widget.tab == ApplicationTab.accounts && knownEmpty)
          Center(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 18),
              child: Column(
                children: [
                  Text('添加第一个账号', style: context.theme.typography.display.sm),
                  const SizedBox(height: 6),
                  Text(
                    app == ManagedApp.codex
                        ? '保存官方账号，在套餐和工作区之间切换。'
                        : '添加${app.navigationLabel}账号后可查看账号权益。',
                  ),
                  const SizedBox(height: 10),
                  WorkspaceAction(
                    '添加账号',
                    codex != null && !codex.canMutate ? null : widget.add,
                    primary: true,
                  ),
                ],
              ),
            ),
          ),
        if (widget.tab == ApplicationTab.accounts && issue != null)
          Container(
            margin: const EdgeInsets.only(bottom: 14),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
            decoration: BoxDecoration(
              color: context.desktopPalette.warningSurface,
              borderRadius: context.theme.style.borderRadius.sm,
            ),
            child: Row(
              children: [
                Icon(
                  FLucideIcons.keyRound,
                  color: context.desktopPalette.warning,
                  size: 16,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    '${issue.nickname.isEmpty ? issue.label : issue.nickname}需要重新授权',
                    style: context.theme.typography.body.sm.copyWith(
                      color: context.desktopPalette.warning,
                    ),
                  ),
                ),
                if (widget.openAccount != null)
                  WorkspaceAction(
                    '查看账号',
                    () => widget.openAccount!(issue),
                    link: true,
                  ),
              ],
            ),
          ),
        if (widget.tab == ApplicationTab.accounts &&
            candidates.isNotEmpty &&
            widget.openRewards != null)
          Align(
            alignment: Alignment.centerRight,
            child: RewardBatchAction(
              rewards: widget.rewards!,
              scope: scope,
              label:
                  '${app == ManagedApp.zcode ? '辅助领取' : '辅助签到'}（${candidates.length}）',
              link: true,
            ),
          ),
        if (widget.tab == ApplicationTab.accounts && activeFilter != null)
          Align(
            alignment: Alignment.centerLeft,
            child: WorkspaceAction(
              '$activeFilter · ${usable[activeFilter]!.length} 个账号　×',
              () => setState(() => _filter = null),
              link: true,
            ),
          ),
        Offstage(
          offstage:
              widget.tab == ApplicationTab.models ||
              (widget.tab == ApplicationTab.settings &&
                  (app == ManagedApp.codex || service == null)),
          child: ApplicationAccountSelection(
            settings: widget.tab == ApplicationTab.settings,
            rewardAccounts: widget.rewards == null
                ? null
                : {
                    for (final a in candidates) a.key,
                    for (final a in members)
                      if (widget.rewards!.needsOfficialVerification(a)) a.key,
                  },
            ids: activeFilter == null ? null : usable[activeFilter],
            child: widget.accountPanel,
          ),
        ),
        if (widget.tab == ApplicationTab.accounts && observed != null)
          Padding(
            padding: const EdgeInsets.only(top: 18),
            child: Text(
              '最近核对 · ${accountDate(observed)} ${accountTime(observed)}',
              style: context.theme.typography.body.xs.copyWith(
                color: context.theme.colors.mutedForeground,
              ),
            ),
          ),
        if (widget.tab == ApplicationTab.models) ...[
          if (usable.isEmpty)
            WorkspaceList([
              WorkspaceRow(
                directory.isEmpty ? empty.summary : '暂无可用模型',
                subtitle: directory.isEmpty ? empty.detail : '请核对账号的模型权限及适用额度。',
                end: modelAction,
              ),
            ]),
          for (final m in directory.where((m) => usable.containsKey(m.id)))
            WorkspaceRow(
              m.id,
              marker: const WorkspaceMarker(FLucideIcons.layers),
              subtitle: members
                  .where((a) => usable[m.id]!.contains(a.key))
                  .map((a) => a.label)
                  .join('、'),
              end: WorkspaceAction(
                '${usable[m.id]!.length} 个可用账号',
                () => showModelAccounts(m.id),
                link: true,
              ),
              open: () => showModelAccounts(m.id),
            ),
        ],
        if (widget.tab == ApplicationTab.settings) ...[
          if (app == ManagedApp.zcode && service != null)
            ApplicationFundingRule(
              service,
              openPolicy: () => _openModelGuide(
                context,
                Uri.parse('https://zcode.z.ai/cn/docs/qa'),
              ),
            ),
          if (codex != null)
            WorkspaceRow(
              '本机登录记录',
              subtitle: '最近观察到的认证记录，实际登录身份可在 Codex 中核对。',
              end: WorkspaceAction(
                '刷新记录',
                codex.supported && !codex.reading && !codex.busy
                    ? codex.refreshSnapshot
                    : null,
              ),
            ),
          if (directory.isNotEmpty) ...[
            const WorkspaceSectionTitle('管理开放模型'),
            WorkspaceList([
              for (final m in directory)
                WorkspaceRow(
                  m.id,
                  open: () => widget.openModel(m.id),
                  end: Wrap(
                    children: [
                      for (final p in m.sourceProviders.where(
                        app.nativeProviders.contains,
                      ))
                        ApplicationModelRule(service!, p, m),
                    ],
                  ),
                ),
            ]),
          ],
          if (directory.isEmpty && modelAction != null)
            WorkspaceRow(
              empty.summary,
              subtitle: empty.detail,
              end: modelAction,
            ),
          if (widget.invitation != null)
            WorkspaceGroup(
              children: [
                InvitationSettingsPanel(
                  key: ValueKey(app),
                  settings: widget.invitation!,
                ),
              ],
            ),
        ],
      ],
    );
  }
}
