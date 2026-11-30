import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/ui_preferences.dart';
import '../lib/managed_app.dart';

void main() {
  test('account and model navigation share one expanded group', () async {
    String? stored;
    final preferences = UiPreferences(write: (value) async => stored = value);
    addTearDown(preferences.dispose);
    preferences.setModelsExpanded(true);
    expect(preferences.modelsExpanded, isTrue);
    expect(preferences.appsExpanded, isFalse);
    preferences.setAppsExpanded(true);
    expect(preferences.appsExpanded, isTrue);
    expect(preferences.modelsExpanded, isFalse);
    preferences.setModelsExpanded(false);
    expect(preferences.appsExpanded, isTrue);
    await preferences.saved;
    final restored = UiPreferences(read: () async => stored);
    addTearDown(restored.dispose);
    await restored.load();
    expect(restored.appsExpanded, isTrue);
    expect(restored.modelsExpanded, isFalse);

    final legacy = UiPreferences(
      read: () async => '{"appsExpanded":true,"modelsExpanded":true}',
    );
    addTearDown(legacy.dispose);
    await legacy.load();
    expect(legacy.modelsExpanded, isTrue);
    expect(legacy.appsExpanded, isFalse);
  });

  test(
    'restart restores user ordering and independent regional favorites',
    () async {
      String? stored;
      final preferences = UiPreferences(write: (value) async => stored = value);
      preferences.reorder(5, 0);
      preferences.toggleFavorite('qoderCn/same-id');
      preferences.setPageSize('workbuddy', 5);
      preferences.setTheme(ThemeMode.dark);
      preferences.setAppVisible(ManagedApp.qoder, false);
      preferences.setAppsExpanded(false);
      await preferences.saved;
      final restored = UiPreferences(read: () async => stored);
      await restored.load();
      expect(restored.appOrder.map((a) => a.name), [
        'workbuddy',
        'zcode',
        'qoderCn',
        'qoder',
        'minimaxCn',
        'minimax',
        'traeCn',
        'loomy',
        'codex',
        ...ManagedApp.values
            .skipWhile((app) => app != ManagedApp.codex)
            .skip(1)
            .map((app) => app.name),
      ]);
      expect(restored.isFavorite('qoderCn/same-id'), isTrue);
      expect(restored.isFavorite('qoder/same-id'), isFalse);
      expect(restored.pageSize('workbuddy'), 5);
      expect(restored.pageSize('qoder'), 10);
      expect(restored.themeMode, ThemeMode.dark);
      expect(restored.isAppVisible(ManagedApp.qoder), isFalse);
      expect(restored.isAppVisible(ManagedApp.qoderCn), isTrue);
      expect(restored.appsExpanded, isFalse);
      restored.setAppVisible(ManagedApp.qoder, true);
      expect(restored.appOrder.indexOf(ManagedApp.qoder), 3);
    },
  );
  test(
    'unknown and duplicate app IDs cannot hide newly supported apps',
    () async {
      final preferences = UiPreferences(
        read: () async => jsonEncode({
          'appOrder': ['qoder', 'lobsterai', 'qoder', null, 'zcode'],
          'pageSizes': {'qoder': 999},
          'theme': 'invalid',
          'collapsed': true,
        }),
      );
      await preferences.load();
      expect(preferences.appOrder.map((a) => a.name), [
        'qoder',
        'zcode',
        'qoderCn',
        'minimaxCn',
        'minimax',
        'workbuddy',
        'traeCn',
        'loomy',
        'codex',
        ...ManagedApp.values
            .skipWhile((app) => app != ManagedApp.codex)
            .skip(1)
            .map((app) => app.name),
      ]);
      expect(preferences.pageSize('qoder'), 10);
      expect(preferences.themeMode, ThemeMode.system);
      expect(ManagedApp.values.every(preferences.isAppVisible), isTrue);
      expect(preferences.appsExpanded, isFalse);
      String? rewritten;
      final legacy = UiPreferences(
        read: () async => jsonEncode({'collapsed': true}),
        write: (value) async => rewritten = value,
      );
      await legacy.load();
      legacy.setComfortable(true);
      await legacy.saved;
      expect((jsonDecode(rewritten!) as Map).containsKey('collapsed'), isFalse);
      legacy.dispose();
      final corrupt = UiPreferences(read: () async => '{bad json');
      await corrupt.load();
      expect(corrupt.appOrder, ManagedApp.values);
      expect(corrupt.error, isNotNull);
    },
  );
  test(
    'slow writes are serialized and failed persistence can be retried',
    () async {
      final first = Completer<void>();
      var writes = 0;
      String? stored;
      var fail = false;
      final preferences = UiPreferences(
        write: (value) async {
          if (++writes == 1) await first.future;
          if (fail) throw StateError('synthetic failure');
          stored = value;
        },
      );
      preferences.reorder(5, 0);
      preferences.reorder(0, 2);
      await Future<void>.delayed(Duration.zero);
      expect(writes, 1);
      first.complete();
      await preferences.saved;
      expect((jsonDecode(stored!) as Map)['appOrder'], [
        'zcode',
        'qoderCn',
        'workbuddy',
        'qoder',
        'minimaxCn',
        'minimax',
        'traeCn',
        'loomy',
        'codex',
        ...ManagedApp.values
            .skipWhile((app) => app != ManagedApp.codex)
            .skip(1)
            .map((app) => app.name),
      ]);
      fail = true;
      preferences.setComfortable(true);
      await preferences.saved;
      expect(preferences.error, isNotNull);
      expect(preferences.comfortable, isTrue);
      fail = false;
      preferences.retrySave();
      await preferences.saved;
      expect(preferences.error, isNull);
      expect((jsonDecode(stored!) as Map)['comfortable'], true);
    },
  );
}
