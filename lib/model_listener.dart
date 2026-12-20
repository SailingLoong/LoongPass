import 'dart:async';
import 'dart:io';

/// A loopback listener owned together with the HTTP server attached to it.
/// HttpServer.listenOn leaves its underlying socket open on shutdown.
class ModelListener extends StreamView<Socket> implements ServerSocket {
  ModelListener._(this._socket) : super(_socket);
  final ServerSocket _socket;
  late final HttpServer http = HttpServer.listenOn(this);

  static Future<ModelListener> bind(int port) async => ModelListener._(
    await ServerSocket.bind(InternetAddress.loopbackIPv4, port),
  );

  @override
  InternetAddress get address => _socket.address;

  @override
  int get port => _socket.port;

  @override
  StreamSubscription<Socket> listen(
    void Function(Socket)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) => super.listen(
    (peer) {
      // On Darwin a reset between accept and the SDK setting TCP_NODELAY
      // raises EINVAL synchronously, before the HTTP request stream exists.
      // Limit recovery to that socket handoff. Request errors stay observable.
      try {
        onData?.call(peer);
      } on OSError catch (error) {
        peer.destroy();
        if (!Platform.isMacOS || error.errorCode != 22) rethrow;
      }
    },
    onError: onError,
    onDone: onDone,
    cancelOnError: cancelOnError,
  );

  @override
  Future<ServerSocket> close() async {
    try {
      await _socket.close();
    } finally {
      await http.close(force: true);
    }
    return this;
  }
}
