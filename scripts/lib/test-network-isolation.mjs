import net from 'node:net';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('O isolamento de rede exige banco de teste em memoria.');
}

const local = (host) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(host || '').toLowerCase());
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!local(url.hostname)) throw new Error(`Acesso externo bloqueado na suite: ${url.origin}`);
  return originalFetch(input, init);
};

const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect e os clientes HTTP também passam [opções, callback] ao socket.
  const target = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof target === 'object' && target !== null
    ? target.host ?? target.hostname ?? 'localhost'
    : typeof args[1] === 'string' ? args[1] : 'localhost';
  // O teste de SSRF simula DNS. Preserve erros do resolvedor e confira cada IP antes da conexão.
  if (typeof target?.lookup === 'function' && !net.isIP(host)) {
    const lookup = target.lookup;
    target.lookup = (name, options, callback) => lookup(name, options, (err, result, family) => {
      if (err) return callback(err);
      const addresses = Array.isArray(result) ? result.map(item => item.address) : [result];
      if (!addresses.every(local)) return callback(new Error('Conexao externa bloqueada na suite'));
      callback(null, result, family);
    });
  } else if (!local(host)) {
    throw new Error(`Conexao externa bloqueada na suite: ${host}`);
  }
  return originalConnect.apply(this, args);
};
