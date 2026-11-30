#!/usr/bin/env python3
"""Exercise changing field values and roles through the macOS accessibility bridge."""
import argparse
import asyncio
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from build_macos_release import build_lock
from macos_flutter import BASE, SOURCE, digest, macos_flutter

ROOT = Path(__file__).resolve().parents[1]


async def run_fixture(command, *, env=None, idle_timeout=90):
    """Allow a cold launch and bound the wait for each distinct native transition."""
    process = await asyncio.create_subprocess_exec(
        *command, env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    errors = asyncio.create_task(process.stderr.read())
    clock = asyncio.get_running_loop().time
    deadline = clock() + idle_timeout
    states = set()
    output = []
    try:
        while True:
            line = await asyncio.wait_for(process.stdout.readline(), deadline - clock())
            if not line:
                break
            output.append(line)
            message = line.decode(errors='replace')
            print(message, end='', flush=True)
            state = message.strip()
            if state.startswith('Checking ') and state not in states:
                states.add(state)
                deadline = clock() + idle_timeout
        await asyncio.wait_for(process.wait(), deadline - clock())
    except asyncio.TimeoutError:
        if process.returncode is None:
            process.kill()
        await process.wait()
        raise subprocess.TimeoutExpired(
            command, idle_timeout, output=b''.join(output), stderr=await errors) from None
    return subprocess.CompletedProcess(command, process.returncode,
                                      b''.join(output).decode(errors='replace'),
                                      (await errors).decode(errors='replace'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--legacy', action='store_true', help='Confirm the original SDK crash')
    args = parser.parse_args()
    if sys.platform != 'darwin':
        parser.error('This check requires the macOS embedder')
    if args.legacy:
        flutter = shutil.which(os.environ.get('FLUTTER_BIN') or 'flutter')
        if not flutter or digest(Path(flutter).resolve().parents[1] / SOURCE) != BASE:
            parser.error('--legacy requires FLUTTER_BIN to point to the unmodified pinned Flutter SDK')
    else:
        flutter = str(macos_flutter())
    environment = dict(os.environ, PUB_HOSTED_URL='https://pub.dev')
    lock = (ROOT / 'pubspec.lock').read_text()

    def version(package):
        block = re.search(r'(?ms)^  ' + re.escape(package) + r':\n(.*?)(?=^  \S|\Z)', lock)[1]
        return re.search(r'(?m)^    version: "([^"]+)"', block)[1]

    with build_lock(ROOT), tempfile.TemporaryDirectory(prefix='loongpass-select-semantics-') as scratch:
        fixture = Path(scratch) / 'select_smoke'
        subprocess.run([flutter, 'create', '--empty', '--platforms=macos', '--no-pub',
                        '--org', 'com.sailingloong.smoke', '--project-name', 'select_smoke',
                        str(fixture)], env=environment, check=True)
        (fixture / 'pubspec.yaml').write_text(
            "name: select_smoke\npublish_to: none\nversion: 1.0.0+1\nenvironment:\n"
            "  sdk: '>=3.14.0 <4.0.0'\ndependencies:\n  flutter:\n    sdk: flutter\n"
            f"  forui: {version('forui')}\n  material_ui: {version('material_ui')}\n"
            "flutter:\n  uses-material-design: true\n")
        shutil.copy2(ROOT / 'pubspec.lock', fixture / 'pubspec.lock')
        shutil.copy2(ROOT / 'lib/select_field_semantics.dart', fixture / 'lib/select_field_semantics.dart')
        shutil.copy2(ROOT / 'tool/read_only_field_smoke.dart', fixture / 'lib/read_only_field_smoke.dart')
        source = (ROOT / 'tool/select_semantics_smoke.dart').read_text()
        source = source.replace("'../lib/select_field_semantics.dart'", "'select_field_semantics.dart'")
        (fixture / 'lib/main.dart').write_text(source)
        window = fixture / 'macos/Runner/MainFlutterWindow.swift'
        native = window.read_text()
        needle = 'RegisterGeneratedPlugins(registry: flutterViewController)'
        assert native.count(needle) == 1, 'Unsupported Flutter fixture template'
        # Test-only: force the pinned embedder's bridge without changing OS accessibility settings.
        native = native.replace(needle, needle + """
    let probe = FlutterMethodChannel(name: "loongpass.test/accessibility",
                                     binaryMessenger: flutterViewController.engine.binaryMessenger)
    probe.setMethodCallHandler { [weak flutterViewController] call, result in
      guard let view = flutterViewController?.view else { result(0); return }
      // AppKit materializes Flutter's native editable fields when an AX client
      // accesses their parents. Exercise the same public traversal first.
      var roles = Set<String>()
      var values = [String: [String]]()
      var field = [String: Any]()
      var seen = Set<ObjectIdentifier>()
      func visit(_ node: NSObject) {
        guard seen.insert(ObjectIdentifier(node)).inserted else { return }
        let role = NSSelectorFromString("accessibilityRole")
        if node.responds(to: role), let value = node.perform(role)?.takeUnretainedValue() as? String {
          roles.insert(value)
          let axValue = NSSelectorFromString("accessibilityValue")
          if node.responds(to: axValue),
             let text = node.perform(axValue)?.takeUnretainedValue() as? String {
            values[value, default: []].append(text)
            if text == call.arguments as? String, let ax = node as? NSAccessibilityProtocol {
              field["enabled"] = ax.isAccessibilityEnabled()
              if ax.accessibilitySelectedTextRange().length > 0 {
                field["selection"] = ax.accessibilitySelectedText()
              }
            }
          }
        }
        let selector = NSSelectorFromString("accessibilityChildren")
        if node.responds(to: selector),
           let children = node.perform(selector)?.takeUnretainedValue() as? [NSObject] {
          for child in children { visit(child) }
        }
      }
      visit(view)
      for child in view.subviews { visit(child) }
      func fields(_ node: NSView) -> [NSTextField] {
        (node as? NSTextField).map { [$0] } ?? node.subviews.flatMap(fields)
      }
      let sizedFields = fields(view).filter { !$0.frame.isEmpty }.count
      result(["roles": roles.sorted(), "sizedFields": sizedFields, "values": values, "field": field,
              "active": NSApp.isActive, "keyWindow": view.window?.isKeyWindow ?? false])
    }
    DispatchQueue.main.async {
      self.makeKeyAndOrderFront(nil)
      if #available(macOS 14.0, *) { NSApp.activate() }
      flutterViewController.engine.setValue(true, forKey: "semanticsEnabled")
    }""")
        window.write_text(native)
        subprocess.run([flutter, 'pub', 'get', '--offline'], cwd=fixture, env=environment, check=True)
        subprocess.run([flutter, 'build', 'macos', '--release', '--no-pub',
                        '--dart-define=LEGACY_SELECTOR=' + str(args.legacy).lower()],
                       cwd=fixture, env=environment, check=True)
        executable = fixture / 'build/macos/Build/Products/Release/select_smoke.app/Contents/MacOS/select_smoke'
        result = asyncio.run(run_fixture([str(executable)], env=environment))
        assert 'Invalid engine handle' not in result.stderr, result.stderr
        if args.legacy:
            assert result.returncode != 0 and 'startEditing' in result.stderr, result.stderr
            print('Confirmed original startEditing crash with native semantics')
        else:
            assert result.returncode == 0, f"exit {result.returncode}: {result.stdout}\n{result.stderr}"
            assert 'Failed to update ui::AXTree' not in result.stderr, result.stderr
            assert 'NATIVE_SELECTOR_SMOKE_PASS' in result.stdout, result.stderr
            assert result.stdout.count('NATIVE_TEXT_FIELD_FRAME_AND_ROLE') == 2, result.stdout
            print('Native selectors, search field frames and accessibility roles passed')
        failures = []
        for field in ('calendar', 'selectable', 'readOnly', 'disabled', 'disabledSemantics'):
            print(f'Checking native {field}', flush=True)
            try:
                check = asyncio.run(run_fixture([str(executable)],
                                    env=dict(environment, LOONGPASS_TEST_FIELD=field)))
            except subprocess.TimeoutExpired as error:
                output = (error.stdout or b'') + (error.stderr or b'')
                failures.append(f'{field} made no progress for {error.timeout}s:\n{output.decode(errors="replace")}')
                continue
            if args.legacy:
                passed = check.returncode != 0 and 'AXPlatformNodeCocoa startEditing' in check.stderr
            else:
                passed = (check.returncode == 0 and f'NATIVE_FIELD_PASS {field}' in check.stdout
                          and 'Failed to update ui::AXTree' not in check.stderr)
            if not passed:
                failures.append(f'{field} (exit {check.returncode}): {check.stdout}\n{check.stderr}')
            elif args.legacy:
                print(f'Confirmed original {field} crash')
        if failures:
            raise SystemExit('\n'.join(failures))


if __name__ == '__main__':
    main()
