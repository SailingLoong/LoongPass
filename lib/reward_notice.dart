import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';
import 'package:material_ui/material_ui.dart' show Tooltip, TooltipState;

import 'desktop_theme.dart';

/// Separate focus and tap target even when the adjacent action is disabled.
class RewardNotice extends StatefulWidget {
  const RewardNotice({super.key});
  static const message = '有概率被封号或限制使用，使用者自行承担责任。';
  static const label = '注意，辅助签到风险';
  @override
  State<RewardNotice> createState() => _RewardNoticeState();
}

class _RewardNoticeState extends State<RewardNotice> {
  final tip = GlobalKey<TooltipState>();
  void show() => tip.currentState?.ensureTooltipVisible();
  @override
  Widget build(BuildContext context) => Tooltip(
    key: tip,
    message: RewardNotice.message,
    excludeFromSemantics: true,
    waitDuration: const Duration(milliseconds: 180),
    child: CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.escape):
            Tooltip.dismissAllToolTips,
      },
      child: Focus(
        onFocusChange: (focused) {
          if (focused) show();
        },
        canRequestFocus: false,
        child: Semantics(
          hint: RewardNotice.message,
          child: FButton.icon(
            semanticsLabel: RewardNotice.label,
            variant: FButtonVariant.ghost,
            size: FButtonSizeVariant.sm,
            onPress: show,
            child: Icon(
              FLucideIcons.triangleAlert,
              size: 16,
              color: context.desktopPalette.warning,
            ),
          ),
        ),
      ),
    ),
  );
}

class RewardControl extends StatelessWidget {
  const RewardControl({super.key, required this.child, this.showNotice = true});
  final Widget child;
  final bool showNotice;
  @override
  Widget build(BuildContext context) => showNotice
      ? Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(child: child),
            const RewardNotice(),
          ],
        )
      : child;
}
