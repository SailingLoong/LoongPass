import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'plugin_rewards.dart';
import 'plugin_accounts.dart';
import 'reward_notice.dart';
import 'workspace_rows.dart';
import 'workspace_controls.dart';

class RewardBatchAction extends StatelessWidget {
  const RewardBatchAction({
    super.key,
    required this.rewards,
    this.onStarted,
    this.scope,
    this.label = '一键辅助签到',
    this.link = false,
  });
  final PluginRewards rewards;
  final VoidCallback? onStarted;
  final Set<AccountRegistration>? scope;
  final String label;
  final bool link;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([rewards.accounts, rewards.batch]),
    builder: (context, _) {
      final batch = rewards.batch.value;
      final running = batch != null && batch.checked < batch.total;
      final targets = scope == null
          ? rewards.candidates
          : rewards.candidatesFor(scope!);
      final shown = targets.map((a) => a.registration).toSet();
      final count = shown.length;
      return RewardControl(
        child: FButton(
          key: const ValueKey('reward-batch-action'),
          size: FButtonSizeVariant.sm,
          variant: link ? FButtonVariant.ghost : FButtonVariant.primary,
          mainAxisSize: MainAxisSize.min,
          onPress: running || count == 0
              ? null
              : () {
                  if (rewards.batchInProgress) return;
                  rewards.claimSelection(shown);
                  onStarted?.call();
                },
          child: Text(
            running ? '正在核对 ${batch.checked}/${batch.total}' : '$label（$count）',
          ),
        ),
      );
    },
  );
}

class RewardBatchStatus extends StatelessWidget {
  const RewardBatchStatus({super.key, required this.rewards, this.scope});
  final Set<AccountRegistration>? scope;
  final PluginRewards rewards;
  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
    valueListenable: rewards.batch,
    builder: (context, batch, _) {
      if (batch == null || batch.checked < batch.total)
        return const SizedBox.shrink();
      final results = rewards.resultsFor(scope);
      if (results.isEmpty) return const SizedBox.shrink();
      return Semantics(
        liveRegion: true,
        child: WorkspaceRow(
          '本次已核对 ${results.length} 个账号',
          subtitle: results.map((r) => '${r.label} · ${r.status}').join('、'),
          end: WorkspaceAction(
            '查看本次回执',
            () => showFDialog<void>(
              context: context,
              builder: (ctx, style, animation) => FDialog(
                animation: animation,
                builder: (ctx, _) => SingleChildScrollView(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('本次辅助签到结果', style: ctx.theme.typography.display.sm),
                      for (final r in results)
                        WorkspaceRow(
                          r.label,
                          subtitle: r.receipt?.display ?? r.status,
                        ),
                      if (batch.balanceUnavailable) const Text('额度尚未更新'),
                      WorkspaceAction('完成', () => Navigator.pop(ctx)),
                    ],
                  ),
                ),
              ),
            ),
            link: true,
          ),
        ),
      );
    },
  );
}
