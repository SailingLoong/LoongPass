part of 'workspace_accounts.dart';

class WorkspaceActivityPage extends StatefulWidget {
  const WorkspaceActivityPage({
    super.key,
    required this.registry,
    this.rewards,
    this.serviceStatus,
    this.onAdd,
  });
  final AccountWorkspaceRegistry registry;
  final PluginRewards? rewards;
  final ValueChanged<ManagedApp>? onAdd;
  final Widget? serviceStatus;
  @override
  State<WorkspaceActivityPage> createState() => WorkspaceActivityPageState();
}

enum _RewardView {
  accounts('本次可处理', '当前范围没有可批量处理的账号。'),
  all('全部账号及原因', '没有匹配的已保存账号。'),
  receipts('领取记录', '暂无已确认的领取记录。');

  const _RewardView(this.label, this.empty);
  final String label, empty;
}

class WorkspaceActivityPageState extends State<WorkspaceActivityPage> {
  var _view = _RewardView.accounts;
  final _search = TextEditingController();
  String query = '';
  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  ManagedApp? filter;
  void focusApp(ManagedApp app) => setState(() {
    filter = app;
    _search.clear();
    query = '';
    _view = _RewardView.all;
  });
  void showReceipts() => setState(() => _view = _RewardView.receipts);
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.registry,
    builder: (context, _) {
      final owner = widget.rewards;
      final sources = {
        for (final a in owner?.accounts.accounts ?? <PluginAccount>[])
          '${ManagedApp.forProvider(a.provider)?.name}/${a.key}': a,
      };
      final eligible =
          owner?.candidates.map((a) => a.registration).toSet() ?? {};
      final reasons = {
        for (final a in widget.registry.accounts)
          a.entry.id: sources[a.entry.id] == null
              ? a.entry.hasRewards
                    ? a.entry.statusLabel ?? a.entry.status
                    : '此应用未提供辅助签到'
              : owner!.participationReason(sources[a.entry.id]!, eligible),
      };
      final q = query.trim().toLowerCase();
      final accounts = widget.registry.accounts
          .where(
            (a) =>
                (filter == null || filter == a.app) &&
                '${a.entry.label} ${a.entry.identity} ${a.app.label} ${a.app.region} ${reasons[a.entry.id]}'
                    .toLowerCase()
                    .contains(q),
          )
          .toList();
      final actionable = {
        for (final a in accounts)
          if (a.entry.rewardAction != null &&
              (owner == null ||
                  eligible.contains(sources[a.entry.id]?.registration) ||
                  sources[a.entry.id] != null &&
                      owner.needsOfficialVerification(sources[a.entry.id]!)))
            a.entry.id,
      };
      final members = accounts.where((a) {
        final p = sources[a.entry.id];
        if (_view == _RewardView.receipts) return a.entry.receipt != null;
        if (q.isNotEmpty || _view == _RewardView.all) return true;
        return eligible.contains(p?.registration) ||
            a.entry.hasRewards &&
                (a.entry.needsAttention ||
                    actionable.contains(a.entry.id) ||
                    a.entry.resolution != null);
      }).toList();
      final refs = {
        for (final a in accounts)
          if (sources[a.entry.id] case final p?) p.registration,
      };
      return WorkspacePage(
        title: '辅助签到',
        action: widget.onAdd == null
            ? null
            : _AddAccount(onSelected: widget.onAdd!),
        children: [
          WorkspaceTabs(
            [for (final view in _RewardView.values) view.label],
            _view.index,
            (i) => setState(() => _view = _RewardView.values[i]),
          ),
          if (owner != null && _view != _RewardView.receipts)
            RewardBanner(
              rewards: owner,
              scope: refs,
              scopeLabel: q.isNotEmpty
                  ? '当前筛选'
                  : filter?.navigationLabel ?? '全部应用',
            ),
          Wrap(
            spacing: 10,
            runSpacing: 8,
            children: [
              WorkspaceSearchField(
                _view == _RewardView.receipts ? '搜索领取记录' : '查找已保存账号',
                (v) => setState(() => query = v),
                controller: _search,
              ),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 230),
                child: FSelect<String>(
                  items: {
                    '全部应用': 'all',
                    for (final app
                        in widget.registry.accounts.map((a) => a.app).toSet())
                      '${app.label} · ${app.region}': app.name,
                  },
                  hint: '全部应用',
                  size: FTextFieldSizeVariant.sm,
                  control: FSelectControl.lifted(
                    value: filter?.name ?? 'all',
                    onChange: (v) => setState(
                      () => filter = ManagedApp.values
                          .where((a) => a.name == v)
                          .firstOrNull,
                    ),
                  ),
                ),
              ),
            ],
          ),
          if (widget.serviceStatus != null) widget.serviceStatus!,
          const SizedBox(height: 12),
          if (widget.serviceStatus == null || members.isNotEmpty)
            _RewardRecords(
              records: members,
              registry: widget.registry,
              view: _view,
              reasons: reasons,
              actionable: actionable,
            ),
          if (_view == _RewardView.accounts)
            Align(
              alignment: Alignment.centerLeft,
              child: WorkspaceAction(
                '查看全部账号及原因',
                () => setState(() => _view = _RewardView.all),
                link: true,
              ),
            ),
        ],
      );
    },
  );
}

class _RewardRecords extends StatelessWidget {
  const _RewardRecords({
    required this.records,
    required this.registry,
    required this.view,
    required this.reasons,
    required this.actionable,
  });
  final List<WorkspaceAccount> records;
  final AccountWorkspaceRegistry registry;
  final _RewardView view;
  final Map<String, String> reasons;
  final Set<String> actionable;
  @override
  Widget build(BuildContext context) {
    if (view == _RewardView.receipts) {
      final receipts = [
        for (final a in records)
          for (final receipt in [
            if (a.entry.receipt case final latest?) latest,
            ...a.entry.previousReceipts,
          ])
            (account: a, receipt: receipt),
      ];
      int time(ClaimReceipt r) =>
          (r.confirmedAt ?? r.observedAt ?? DateTime.tryParse(r.day ?? ''))
              ?.millisecondsSinceEpoch ??
          0;
      receipts.sort((a, b) => time(b.receipt).compareTo(time(a.receipt)));
      if (receipts.isNotEmpty)
        return WorkspaceList([
          for (final r in receipts)
            _AccountLine(
              r.account,
              registry,
              status: r.receipt.display,
              receipt: true,
            ),
        ]);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (records.isEmpty)
          _AccountEmpty(
            title: view.empty,
            icon: Icon(switch (view) {
              _RewardView.accounts ||
              _RewardView.all => FLucideIcons.calendarCheck,
              _RewardView.receipts => FLucideIcons.history,
            }, size: 28),
          ),
        if (records.isNotEmpty)
          WorkspaceList([
            for (final account in records)
              _AccountLine(
                account,
                registry,
                status: reasons[account.entry.id],
                primaryReward: actionable.contains(account.entry.id),
                showResolution: true,
              ),
          ]),
      ],
    );
  }
}
