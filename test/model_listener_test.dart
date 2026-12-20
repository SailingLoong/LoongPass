import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../lib/model_listener.dart';

void main() {
  test('reset clients cannot tear down the listener or keep its port occupied', () async {
    final listener = await ModelListener.bind(0);
    final port = listener.port;
    final client = HttpClient();
    try {
      listener.http.listen((r) async {
        r.response.write('available');
        await r.response.close();
      });
      if (Platform.isMacOS) {
        // Send RST without any HTTP headers to reproduce Darwin's accept race.
        final reset = await Process.run('python3', [
          '-c',
          '''
import socket, struct, sys
for i in range(12):
    with socket.create_connection(('127.0.0.1', int(sys.argv[1]))) as peer:
        peer.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0))
''',
          '$port',
        ]);
        expect(reset.exitCode, 0, reason: reset.stderr.toString());
      }
      final req = await client.get('127.0.0.1', port, '/');
      expect(
        await (await req.close()).transform(systemEncoding.decoder).join(),
        'available',
      );
    } finally {
      client.close(force: true);
      await listener.close();
    }
    final again = await ModelListener.bind(port);
    await again.close();
  });
}
