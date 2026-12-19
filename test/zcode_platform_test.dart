import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/native_zcode_activity.dart';
import '../lib/zcode_api.dart';

void main() {
  final context = <String, dynamic>{
    'version': '3.17.2',
    'platform': 'win32-x64',
    'deviceMid': '00112233-4455-4677-8899-aabbccddeeff',
    'language': 'zh-CN',
    'timezone': 'Asia/Shanghai',
  };
  TestWidgetsFlutterBinding.ensureInitialized();
  test('activity queries use the installed version, current UI language and saved device', () async {
    const channel = MethodChannel('com.sailingloong.loongpass/files');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    String? installed = '3.18.2';
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'zcodeClientVersion');
      expect(call.arguments, isNull);
      return installed;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    final plugin = {...context, 'version': '3.17.2', 'language': 'en-US'};
    expect(await nativeZcodeActivityContext(plugin, 'zh-CN'), {
      ...context,
      'version': '3.18.2',
    });
    installed = null;
    expect(await nativeZcodeActivityContext(plugin, 'zh-CN'), {
      ...context,
      'version': '3.17.2',
    });
  });
  test('Windows account context is accepted and keeps the bound device', () {
    expect(zcodeContext(context), context);
  });
  test('a hold the plugin gives in place of the context asks nothing until it ends', () async {
    const channel = MethodChannel('com.sailingloong.loongpass/files');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    var asked = 0;
    messenger.setMockMethodCallHandler(channel, (call) async {
      asked++;
      return '3.18.2';
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    final hold = {
      'until': DateTime.now().add(const Duration(hours: 12)).toIso8601String(),
      'said': 'suspended for misusing the Start Plan',
    };
    await expectLater(
      nativeZcodeActivityContext({...context, 'suspended': hold}, 'zh-CN'),
      throwsA(
        isA<ZcodeFailure>()
            .having((e) => e.code, 'code', 'suspended')
            .having(
              (e) => e.retryAfterMs,
              'retryAfterMs',
              allOf(
                greaterThan(11 * 3600 * 1000),
                lessThanOrEqualTo(12 * 3600 * 1000),
              ),
            ),
      ),
    );
    expect(asked, 0);
    // a hold whose time has passed is no hold: the context is read as before
    final past = {
      ...context,
      'suspended': {
        'until': DateTime.now()
            .subtract(const Duration(minutes: 1))
            .toIso8601String(),
      },
    };
    expect(await nativeZcodeActivityContext(past, 'zh-CN'), {
      ...context,
      'version': '3.18.2',
    });
    expect(asked, 1);
  });
  test('Mac-created saved contexts remain readable on the Windows host', () {
    for (final platform in ['darwin-arm64', 'darwin-x64']) {
      final saved = {...context, 'platform': platform};
      expect(zcodeContext(saved), saved);
    }
  });
}
