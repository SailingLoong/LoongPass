import 'package:flutter/widgets.dart';
import 'package:forui/forui.dart';

import 'app_navigation_item.dart';
import 'managed_app.dart';
import 'ui_preferences.dart';

class AccountsNavigation extends StatelessWidget {
  const AccountsNavigation({
    super.key,
    required this.preferences,
    required this.compact,
    required this.active,
    required this.selectedApp,
    required this.onOpen,
    required this.onSelectApp,
    required this.onHideApp,
    this.enabledApps,
  });

  final UiPreferences preferences;
  final bool compact, active;
  final ManagedApp? selectedApp;
  final Set<ManagedApp>? enabledApps;
  final VoidCallback onOpen;
  final ValueChanged<ManagedApp> onSelectApp, onHideApp;

  @override
  Widget build(BuildContext context) {
    final apps = preferences.appOrder
        .where((app) => enabledApps == null || enabledApps!.contains(app))
        .toList();
    final visible = apps.where(preferences.isAppVisible).toList();
    final hidden = apps.where((app) => !preferences.isAppVisible(app)).toList();
    final navigation = SidebarNavigationButton(
      key: const Key('nav-accounts'),
      label: '应用',
      icon: const Icon(FLucideIcons.folderOpen, size: 22),
      compact: compact,
      selected: active,
      onPressed: onOpen,
    );
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SidebarDisclosure(
          navigation: navigation,
          label: '应用',
          expanded: preferences.appsExpanded,
          showToggle: true,
          onToggle: () =>
              preferences.setAppsExpanded(!preferences.appsExpanded),
        ),
        if (preferences.appsExpanded)
          Flexible(
            child: Container(
              constraints: BoxConstraints(
                maxHeight: (MediaQuery.sizeOf(context).height * .32).clamp(
                  0,
                  206,
                ),
              ),
              margin: EdgeInsets.only(
                left: compact ? 4 : 16,
                top: 4,
                bottom: 4,
              ),
              padding: EdgeInsets.only(left: compact ? 3 : 8),
              decoration: BoxDecoration(
                border: Border(
                  left: BorderSide(color: context.theme.colors.border),
                ),
              ),
              child: Column(
                key: const Key('account-apps'),
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Flexible(
                    child: CustomScrollView(
                      key: const PageStorageKey('account-app-scroll'),
                      primary: false,
                      shrinkWrap: true,
                      slivers: [
                        SliverReorderableList(
                          key: const Key('visible-app-order'),
                          itemCount: visible.length,
                          onReorderItem: (from, to) => preferences.reorder(
                            preferences.appOrder.indexOf(visible[from]),
                            preferences.appOrder.indexOf(visible[to]),
                          ),
                          proxyDecorator: (child, index, animation) =>
                              MouseRegion(
                                cursor: SystemMouseCursors.grabbing,
                                child: IgnorePointer(
                                  child: ColoredBox(
                                    color: context.theme.colors.muted,
                                    child: child,
                                  ),
                                ),
                              ),
                          itemBuilder: (context, index) {
                            final app = visible[index];
                            return AppNavigationItem(
                              key: ValueKey('visible-${app.name}'),
                              app: app,
                              index: index,
                              compact: compact,
                              nested: true,
                              selected: active && selectedApp == app,
                              onPressed: () => onSelectApp(app),
                              onHide: () => onHideApp(app),
                              onMove: (delta) {
                                final target = index + delta;
                                if (target >= 0 && target < visible.length) {
                                  preferences.reorder(
                                    preferences.appOrder.indexOf(app),
                                    preferences.appOrder.indexOf(
                                      visible[target],
                                    ),
                                  );
                                }
                              },
                            );
                          },
                        ),
                        SliverToBoxAdapter(
                          child: SidebarNavigationButton(
                            label: '全部应用',
                            icon: const Icon(FLucideIcons.layoutGrid, size: 16),
                            compact: compact,
                            selected: false,
                            nested: true,
                            onPressed: onOpen,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (hidden.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: FPopoverMenu(
                        menuAnchor: Alignment.bottomLeft,
                        childAnchor: Alignment.bottomRight,
                        menuBuilder: (context, controller, _) => [
                          FItemGroup(
                            children: [
                              for (final app in hidden)
                                FItem(
                                  key: ValueKey('show-${app.name}'),
                                  prefix: ManagedAppIcon(app: app),
                                  title: Text(app.label),
                                  subtitle: Text(app.region),
                                  onPress: () {
                                    preferences.setAppVisible(app, true);
                                    controller.hide();
                                  },
                                ),
                            ],
                          ),
                        ],
                        builder: (context, controller, _) =>
                            SidebarNavigationButton(
                              key: const Key('show-apps'),
                              label: '展示应用',
                              icon: const Icon(FLucideIcons.plus, size: 18),
                              compact: compact,
                              nested: true,
                              selected: false,
                              onPressed: controller.toggle,
                            ),
                      ),
                    ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}
