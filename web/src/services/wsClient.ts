import type { WsServerMessage } from '../../../shared/types';

export function connectCompanionWs(
  onMessage: (msg: WsServerMessage) => void,
  onConnectionChange: (connected: boolean) => void,
): () => void {
  let disposed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (disposed) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    socket = new WebSocket(url);

    socket.onopen = () => {
      onConnectionChange(true);
    };

    socket.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as WsServerMessage;
        onMessage(parsed);
      } catch {
        // Ignore malformed frame
      }
    };

    socket.onclose = () => {
      onConnectionChange(false);
      if (!disposed) {
        reconnectTimer = window.setTimeout(connect, 2000);
      }
    };

    socket.onerror = () => {
      socket?.close();
    };
  };

  connect();

  return () => {
    disposed = true;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
    }
    socket?.close();
  };
}
