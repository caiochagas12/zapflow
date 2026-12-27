let stopping = false;
let incomplete = false;
const periodic = new Set();
const active = new Set();
const admitted = Symbol("shutdown-admitted");

function reportFailure(error) {
  if (stopping) incomplete = true;
  console.error('[background]', error?.message || error);
}

export function runBackground(fn) {
  let task;
  try { task = Promise.resolve(fn()); }
  catch (error) { reportFailure(error); return; }
  active.add(task);
  task.then(() => active.delete(task), error => { active.delete(task); reportFailure(error); });
}

export function scheduleBackground(fn, delay) {
  return setTimeout(() => runBackground(fn), delay);
}

export function deferBackground(fn) {
  return setImmediate(() => runBackground(fn));
}

export function schedulePeriodic(fn, first, interval) {
  if (stopping) return;
  if (first !== null) {
    const firstTimer = setTimeout(() => {
      periodic.delete(firstTimer);
      if (!stopping) runBackground(fn);
    }, first).unref();
    periodic.add(firstTimer);
  }
  if (interval !== null) periodic.add(setInterval(() => {
    if (!stopping) runBackground(fn);
  }, interval).unref());
}

export function shutdownGate(req, res, next) {
  if (req[admitted]) return next();
  if (stopping) {
    res.setHeader('Connection', 'close');
    return res.status(503).json({ error: 'Servidor em manutenção. Tente novamente.' });
  }
  req[admitted] = true;
  res.once('close', () => {
    if (stopping && !res.writableFinished) incomplete = true;
  });
  next();
}

export function installShutdown({ servers, stopExternal, closeDatabases, timeoutMs = 30000 }) {
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    console.log('[shutdown] drenando');
    for (const timer of periodic) clearTimeout(timer);
    periodic.clear();
    const deadline = setTimeout(() => {
      console.error('[shutdown] prazo excedido; encerramento não confirmado');
      process.exit(1);
    }, timeoutMs).unref();
    let drained = false;
    process.once('beforeExit', () => {
      clearTimeout(deadline);
      if (!drained || incomplete || active.size) {
        console.error('[shutdown] drenagem incompleta; recuperação necessária');
        process.exitCode = 1;
        return;
      }
      try {
        closeDatabases();
        console.log('[shutdown] concluído');
        process.exitCode = 0;
      } catch (error) {
        console.error('[shutdown] falha ao fechar bancos:', error?.message || error);
        process.exitCode = 1;
      }
    });
    try {
      await Promise.all(servers.map(server => new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeIdleConnections();
      })));
      await stopExternal();
      drained = true;
    } catch (error) {
      incomplete = true;
      console.error('[shutdown]', error?.message || error);
    }
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  return stop;
}
