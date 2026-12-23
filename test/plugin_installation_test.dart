import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import '../lib/plugin_installation.dart';
import 'temp_directory.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('publishes and restores the local Magpie README', () async {
    final root = await createTestTempDir('loongpass-bridge-');
    final installation = await PluginInstallation.prepare(
      root.path,
      (path) async => Uint8List.sublistView(await rootBundle.load(path)),
    );
    final bridge = installation.bridgePath;
    final readme = File('$bridge/README.md');
    final unlisted = File('${installation.codePath}/bridge/unlisted.txt');
    await unlisted.writeAsString('extra');

    await installation.publishBridge();
    expect(await File('$bridge/package.json').exists(), isTrue);
    expect(await File('$bridge/unlisted.txt').exists(), isFalse);
    expect(await File('$bridge/launcher.mjs').exists(), isFalse);
    expect(await readme.exists(), isTrue);
    final bundled = await rootBundle.loadString('runtime/bridge/README.md');
    expect(bundled.trim(), isNotEmpty);
    expect(await readme.readAsString(), bundled);

    await readme.delete();
    await installation.publishBridge();
    expect(await readme.readAsString(), bundled);
  });

  test('installs the complete pinned packages and refuses a modified source', () async {
    final root = await Directory.systemTemp.createTemp('loongpass-install-');
    try {
      final installation = await PluginInstallation.prepare(
        root.path,
        (path) => File(path).readAsBytes(),
      );
      expect(
        await File(installation.hostPath).readAsBytes(),
        await File('runtime/vendor/magpie/host.js').readAsBytes(),
      );
      final packages = installation.manifest['packages'] as List;
      expect(packages.map((p) => p['name']), unorderedEquals([
        'workbuddy', 'minimax', 'trae', 'loomy', 'zcode', 'inkstone', 'cloudflare-workers-ai',
      ]));
      expect(
        installation.plugins.map((plugin) => plugin['spec']),
        orderedEquals(packages.map((package) => package['spec'])),
      );
      expect(
        await Directory('${installation.codePath}/vendor/plugins/qoder').exists(),
        isFalse,
      );
      expect(
        await File(
          '${installation.codePath}/vendor/plugins/minimax/connector-tools.mjs',
        ).exists(),
        isTrue,
      );
      await expectLater(
        PluginInstallation.prepare(
          root.path,
          (path) async => path.endsWith('/workbuddy/index.mjs')
              ? utf8.encode('modified')
              : File(path).readAsBytes(),
        ),
        throwsA(isA<FormatException>()),
      );
      expect(await File(installation.hostPath).exists(), isTrue);
      await installation.publishBridge();
      final firstBridge = await File('${installation.bridgePath}/index.mjs')
          .readAsString();
      final next = await PluginInstallation.prepare(root.path, (path) async {
        final bytes = await File(path).readAsBytes();
        return path == 'runtime/bridge/index.mjs'
            ? [...utf8.encode('// new bundled bridge\n'), ...bytes]
            : bytes;
      });
      await next.publishBridge();
      expect(next.codePath, isNot(installation.codePath));
      expect(next.bridgePath, installation.bridgePath);
      expect(
        await File('${next.bridgePath}/index.mjs').readAsString(),
        '// new bundled bridge\n$firstBridge',
      );
      expect(
        await File('${installation.codePath}/bridge/index.mjs').readAsString(),
        firstBridge,
      );
    } finally {
      await root.delete(recursive: true);
    }
  });
}
