import 'package:flutter_test/flutter_test.dart';

import '../lib/plugin_accounts.dart';
import '../lib/plugin_model_service.dart';
import '../lib/magpie_model_routing.dart';
import 'memory_account_store.dart';
import 'model_workspace_fixture.dart';

PluginAccount identity(
  String provider,
  String key,
  List<String> ids, {
  bool giftOnly = false,
}) => PluginAccount(
  key: key,
  active: true,
  facts: {
    'provider': provider,
    'realm': 'cn',
    'uid': key,
    'label': key,
    'registrationId': key,
    'zcodeGiftOnly': giftOnly,
  },
  models: [
    for (final id in ids) {'id': id, 'apiId': id},
  ],
  usage: {'plan': '已核实套餐', 'windows': []},
);

void main() {
  test(
    'undo restores a dormant grant and keeps an independently selected model',
    () async {
      final accounts = WorkspaceFixtureAccounts();
      final a = identity('qoder-cn', 'primary', [
        'deepseek-flash',
        'MiniMax-M3',
      ]);
      accounts.accounts
        ..clear()
        ..add(a);
      final service = PluginModelService(
        accounts: accounts,
        store: MemoryAccountStore('undo'),
        port: 0,
      );
      await service.start();
      addTearDown(service.close);
      await service.enable(a.key, true);
      final token = service.grants.single.token;
      await service.enable(a.key, false);
      final undo = await service.setSourceParticipation(
        'deepseek-flash',
        a.registration,
        true,
      );
      expect(service.grants.single.selectedModels, {'deepseek-flash'});
      await undo();
      expect(service.grants.single.enabled, isFalse);
      expect(service.grants.single.selectedModels, isNull);
      expect(service.grants.single.token, token);
      final revert = await service.setSourceParticipation(
        'deepseek-flash',
        a.registration,
        true,
      );
      await service.setSourceParticipation('MiniMax-M3', a.registration, true);
      await revert();
      expect(service.grants.single.enabled, isTrue);
      expect(service.grants.single.selectedModels, {'MiniMax-M3'});
    },
  );
  test('a first single-model grant is atomic, registration-bound and closed to future discoveries', () async {
    final accounts = WorkspaceFixtureAccounts();
    final a = identity('qoder-cn', 'account-one', [
      'deepseek-flash',
      'MiniMax-M3',
    ]);
    accounts.accounts
      ..clear()
      ..add(a);
    final store = MemoryAccountStore('scope');
    final service = PluginModelService(
      accounts: accounts,
      store: store,
      port: 0,
    );
    await service.start();
    addTearDown(service.close);
    await service.setModelPublished('deepseek-flash', true);
    await service.setModelPublished('MiniMax-M3', true);
    store.beforeWrite = () => Future.error(StateError('storage unavailable'));
    await expectLater(
      service.setModelAccountEnabled('deepseek-flash', a.key, true),
      throwsStateError,
    );
    expect(service.grants.single.enabled, isFalse);
    store.beforeWrite = null;
    await Future.wait([
      for (var i = 0; i < 2; i++)
        service.setModelAccountEnabled('deepseek-flash', a.key, true),
    ]);
    final original = service.grants.single.token;
    expect(original, isNotEmpty);
    a.models.add({'id': 'glm-5.3', 'apiId': 'glm-5.3'});
    await service.setModelPublished('glm-5.3', true);
    Set<String> routed() =>
        MagpieModelRouting(service.catalog).groups.entries
            .where((e) => e.key != MagpieModelRouting.autoGroupId)
            .map((e) => e.value.name)
            .toSet();
    expect(routed(), {'deepseek-flash'});
    await service.setModelAccountEnabled('MiniMax-M3', a.key, true);
    expect(routed(), {'deepseek-flash', 'MiniMax-M3'});
    await service.setModelAccountEnabled('deepseek-flash', a.key, false);
    expect(routed(), {'MiniMax-M3'});
    expect(service.grants.single.token, original);
    final reopened = PluginModelService(
      accounts: accounts,
      store: store,
      port: 0,
    );
    await reopened.start();
    addTearDown(reopened.close);
    expect(reopened.grants.single.selectedModels, {'MiniMax-M3'});
    a.facts['registrationId'] = 'replacement';
    expect(reopened.grants.single.enabled, isFalse);
  });
  test('regional model and ZCode funding restrictions preserve legacy account choices and publications', () async {
    final accounts = WorkspaceFixtureAccounts();
    const trial = 'GLM-5.3-Flash-Trial', ordinary = 'GLM-5.3-Flash';
    final main = identity('zcode', 'main', [trial, ordinary, 'GLM-5.3']);
    final backup = identity('zcode', 'backup', [
      trial,
      ordinary,
      'GLM-5.3',
    ], giftOnly: true);
    final other = identity('qoder-cn', 'other', ['glm-5.3']);
    accounts.accounts
      ..clear()
      ..addAll([main, backup, other]);
    final store = MemoryAccountStore('legacy')
      ..data = {
        'version': 4,
        'enabled': false,
        'grants': {
          for (final a in accounts.accounts)
            a.key: {
              'enabled': true,
              'registrationId': a.registrationId,
              'token': 'fixture-${a.key}',
            },
        },
        'routing': {
          'version': 4,
          'accounts': {
            'glm-5.3-flash': {backup.key: false},
          },
          'published': {'glm-5.3': true, 'glm-5.3-flash': true},
        },
      };
    final service = PluginModelService(
      accounts: accounts,
      store: store,
      port: 0,
    );
    await service.start();
    addTearDown(service.close);
    Set<String> available(String id) => service.catalog
        .singleWhere((m) => m.id == id)
        .bindings
        .where((b) => b.available)
        .map((b) => b.account.key)
        .toSet();
    expect(available('glm-5.3'), {'main', 'other'});
    expect(available('glm-5.3-flash'), {'main'});
    await service.setAppGiftOnly(true);
    expect(available('glm-5.3'), {'other'});
    expect(available('glm-5.3-flash'), {'main'});
    await service.setAppModel('qoder-cn', 'glm-5.3', false);
    expect(available('glm-5.3'), isEmpty);
    expect(
      service.catalog.singleWhere((m) => m.id == 'glm-5.3').published,
      isTrue,
    );
    await service.setAppGiftOnly(false);
    expect(available('glm-5.3'), {'main'});
    await service.setAppModel('qoder-cn', 'glm-5.3', true);
    expect(available('glm-5.3'), {'main', 'other'});
  });
}
