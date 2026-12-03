import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/managed_app.dart';
import '../lib/workspace_applications.dart';
import 'desktop_test_app.dart';
import 'model_workspace_fixture.dart';

import '../lib/app_model_access.dart';
import '../lib/plugin_accounts.dart';

void main() {
  Map<String, Map<String, dynamic>> source(
    Map access, [
    List accounts = const [],
  ]) => {
    'app': {
      'modelAccess': access,
      'accounts': accounts,
      'methods': [
        {'type': 'oauth', 'label': '网页登录'},
        {'type': 'api', 'label': '模型凭据'},
      ],
    },
  };
  PluginAccount member({String? error, bool catalogObserved = true}) =>
      PluginAccount(
        key: 'app#x',
        facts: {'provider': 'app'},
        active: true,
        models: [],
        catalogObserved: catalogObserved,
        error: error,
      );
  test('a completed wallet login distinguishes external models and separate model credentials', () {
    final wallet = appModelAccess(
      {'app'},
      source({'type': 'wallet'}),
      [member()],
      catalogReady: true,
    );
    expect(wallet.summary, '仅账号与积分');
    final external = appModelAccess(
      {'app'},
      source({
        'type': 'external',
        'plugin': 'Providers Hub',
        'url': 'https://github.com/Gyl1219/magpie-providers-hub',
      }),
      [member()],
      catalogReady: true,
    );
    expect(external.detail, contains('Providers Hub'));
    expect(external.guide?.host, 'github.com');
    final separate = appModelAccess(
      {'app'},
      source(
        {'type': 'credential', 'method': 1},
        [
          {'key': 'app#x', 'type': 'oauth'},
        ],
      ),
      [member()],
      catalogReady: true,
    );
    expect(separate.credential, (provider: 'app', method: 1));
    expect(separate.summary, '需要模型凭据');
    final observed = appModelAccess(
      {'app'},
      source(
        {'type': 'credential', 'method': 1},
        [
          {'key': 'app#x', 'type': 'api'},
        ],
      ),
      [member(error: 'catalog_unavailable')],
      catalogReady: true,
    );
    expect(observed.summary, '模型目录读取失败');
  });
  test('pending catalog, unavailable session and an empty observed catalog have distinct labels', () {
    expect(
      appModelAccess({'app'}, {}, [], catalogReady: false).summary,
      '正在读取模型目录',
    );
    expect(
      appModelAccess({'app'}, {'app': {}}, [
        member(error: 'authorization_required'),
      ], catalogReady: true).summary,
      '需要重新授权',
    );
    expect(
      appModelAccess({'app'}, {'app': {}}, [
        member(),
      ], catalogReady: true).summary,
      '账号未返回可开放的型号',
    );
  });
  testDesktopWidgets(
    'AStudio opens its model credential from the empty models tab',
    (tester) async {
      final app = ModelWorkspaceFixture();
      addTearDown(app.dispose);
      app.accounts.providers['astudio'] = {
        'modelAccess': {'type': 'credential', 'method': 1},
        'methods': [
          {'type': 'oauth', 'label': '网页登录'},
          {'type': 'api', 'label': 'AStudio 模型凭据'},
        ],
        'accounts': [
          {'key': 'astudio', 'type': 'oauth'},
        ],
      };
      ModelCredentialMethod? chosen;
      await tester.pumpWidget(
        DesktopTestApp(
          home: ApplicationDetail(
            app: ManagedApp.astudio,
            tab: ApplicationTab.models,
            onTab: (_) {},
            add: () {},
            openModel: (_) {},
            accountPanel: const SizedBox.shrink(),
            models: app.models,
            rewards: app.rewards,
            addModelCredential: (value) => chosen = value,
          ),
        ),
      );
      expect(find.text('需要模型凭据'), findsOneWidget);
      expect(find.text('等待账号返回模型目录'), findsNothing);
      await tester.tap(find.text('添加模型凭据'));
      expect(chosen, (provider: 'astudio', method: 1));
    },
  );
}
