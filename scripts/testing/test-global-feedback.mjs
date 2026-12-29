import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  confirmDialog,
  inputDialog,
  subscribeDialogs,
  resolveActiveDialog,
  cancelDialogById,
  cancelAllDialogs,
  getActiveDialog,
  getDialogQueueLength,
} from '../../src/utils/dialogs.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    cancelAllDialogs();
    await fn();
    cancelAllDialogs();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error('        ', err?.stack || err?.message || err);
    failed++;
  }
}

/**
 * Controlador de host simulado que replica la máquina de estados de GlobalDialogHost
 * (loading, submittingRef, Escape, onConfirm async, validación de inputDialog).
 */
function createMockDialogHost() {
  let active = null;
  let loading = false;
  let submitting = false;
  let error = '';
  const seen = [];

  const unsubscribe = subscribeDialogs((next) => {
    active = next;
    loading = false;
    submitting = false;
    error = '';
    if (next) seen.push(next.id);
  });

  return {
    getActive: () => active,
    isLoading: () => loading,
    getError: () => error,
    getSeenIds: () => [...seen],
    cancel() {
      if (!active || loading || submitting) return false;
      submitting = true;
      return resolveActiveDialog(active.id, active.type === 'input' ? null : false);
    },
    pressEscape() {
      return this.cancel();
    },
    async confirm(inputValue = '') {
      if (!active || loading || submitting) return 'ignored';
      const current = active;

      if (current.type === 'input') {
        const trimmed = String(inputValue).trim();
        if (current.required && trimmed.length === 0) {
          error = 'Este campo es obligatorio.';
          return 'validation_error';
        }
        if (current.minLength > 0 && trimmed.length > 0 && trimmed.length < current.minLength) {
          error = `Debe tener al menos ${current.minLength} caracteres.`;
          return 'validation_error';
        }
        if (current.required && current.minLength > 0 && trimmed.length < current.minLength) {
          error = `Debe tener al menos ${current.minLength} caracteres.`;
          return 'validation_error';
        }
        submitting = true;
        resolveActiveDialog(current.id, inputValue);
        return 'resolved';
      }

      submitting = true;
      if (typeof current.onConfirm === 'function') {
        loading = true;
        error = '';
        try {
          await current.onConfirm();
          if (active?.id !== current.id) return 'stale';
          resolveActiveDialog(current.id, true);
          return 'resolved';
        } catch (err) {
          if (active?.id !== current.id) return 'stale';
          loading = false;
          submitting = false;
          error = err?.message || 'Error';
          return 'onConfirm_error';
        }
      }

      resolveActiveDialog(current.id, true);
      return 'resolved';
    },
    unmount() {
      unsubscribe();
    },
  };
}

console.log('\n=== Pruebas de Estabilidad: Sistema Global de Notificaciones y Diálogos ===\n');

// 1. Cola FIFO simultánea y resolución exacta de Promises
await test('Cola FIFO: solicitudes simultáneas confirmDialog + inputDialog se resuelven en orden estricto', async () => {
  const host = createMockDialogHost();
  const order = [];

  const p1 = confirmDialog({ title: 'D1', variant: 'warning' }).then((v) => {
    order.push(['D1', v]);
    return v;
  });
  const p2 = inputDialog({ title: 'D2', required: true, minLength: 5 }).then((v) => {
    order.push(['D2', v]);
    return v;
  });
  const p3 = confirmDialog({ title: 'D3', variant: 'destructive' }).then((v) => {
    order.push(['D3', v]);
    return v;
  });

  assert.equal(getDialogQueueLength(), 3);
  assert.equal(host.getActive().title, 'D1');

  // Confirmar D1
  await host.confirm();
  assert.equal(host.getActive().title, 'D2');

  // Confirmar D2 con texto válido
  await host.confirm('Motivo válido de prueba');
  assert.equal(host.getActive().title, 'D3');

  // Cancelar D3 con Escape
  host.pressEscape();
  assert.equal(host.getActive(), null);

  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(r1, true);
  assert.equal(r2, 'Motivo válido de prueba');
  assert.equal(r3, false);
  assert.deepEqual(order, [
    ['D1', true],
    ['D2', 'Motivo válido de prueba'],
    ['D3', false],
  ]);

  host.unmount();
});

// 2. Idempotencia ante resoluciones duplicadas
await test('Idempotencia: resolver el mismo ID dos veces nunca resuelve el siguiente diálogo en cola', async () => {
  const host = createMockDialogHost();

  const p1 = confirmDialog({ title: 'Primero' });
  const p2 = confirmDialog({ title: 'Segundo' });

  const firstId = host.getActive().id;
  assert.equal(resolveActiveDialog(firstId, true), true);
  // Segundo intento con el mismo ID debe ser ignorado
  assert.equal(resolveActiveDialog(firstId, false), false);
  assert.equal(host.getActive().title, 'Segundo');

  host.cancel();
  assert.equal(await p1, true);
  assert.equal(await p2, false);
  host.unmount();
});

// 3. Manejo de errores en onConfirm sin bloquear la cola
await test('Errores en onConfirm: restaura estado loading, permite cancelar/reintentar y no bloquea la cola', async () => {
  const host = createMockDialogHost();
  let attempts = 0;

  const p1 = confirmDialog({
    title: 'Operación con fallo inicial',
    variant: 'destructive',
    onConfirm: async () => {
      attempts++;
      if (attempts === 1) {
        throw new Error('Fallo simulado de red');
      }
    },
  });
  const p2 = confirmDialog({ title: 'Siguiente en cola' });

  // Primer intento falla
  const res1 = await host.confirm();
  assert.equal(res1, 'onConfirm_error');
  assert.equal(host.isLoading(), false);
  assert.equal(host.getError(), 'Fallo simulado de red');
  assert.equal(host.getActive().title, 'Operación con fallo inicial');

  // El usuario puede cancelar tras el error y la cola avanza normalmente al siguiente diálogo
  host.cancel();
  assert.equal(await p1, false);
  assert.equal(host.getActive().title, 'Siguiente en cola');
  assert.equal(host.getError(), '', 'El error del diálogo anterior no debe contaminar el siguiente');

  await host.confirm();
  assert.equal(await p2, true);
  host.unmount();
});

// 4. Doble clic y bloqueo de cierre mientras onConfirm está en loading
await test('Concurrencia: doble clic sobre confirmar y Escape durante loading se ignoran de forma segura', async () => {
  const host = createMockDialogHost();
  let executions = 0;
  let releaseAsync;

  const p1 = confirmDialog({
    title: 'Operación lenta',
    variant: 'destructive',
    onConfirm: () =>
      new Promise((resolve) => {
        executions++;
        releaseAsync = resolve;
      }),
  });

  // Dispara primer clic
  const click1 = host.confirm();
  assert.equal(host.isLoading(), true);

  // Segundo clic simultáneo debe ignorarse
  const click2 = await host.confirm();
  assert.equal(click2, 'ignored');

  // Escape y Cancelar durante loading deben ignorarse
  assert.equal(host.pressEscape(), false);
  assert.equal(host.cancel(), false);
  assert.equal(executions, 1);

  // Liberar operación
  releaseAsync();
  assert.equal(await click1, 'resolved');
  assert.equal(await p1, true);
  assert.equal(executions, 1);

  host.unmount();
});

// 5. Desmontaje del componente solicitante (AbortSignal) sin bloquear la cola
await test('AbortSignal: desmontar componente solicitante cancela su diálogo sin afectar otros en cola', async () => {
  const host = createMockDialogHost();
  const ac1 = new AbortController();
  const ac2 = new AbortController();

  const p1 = confirmDialog({ title: 'Activo', signal: ac1.signal });
  const p2 = inputDialog({ title: 'En espera', signal: ac2.signal });
  const p3 = confirmDialog({ title: 'Tercero estable' });

  // Desmonta el segundo componente mientras está en espera
  ac2.abort();
  assert.equal(await p2, null);
  assert.equal(getDialogQueueLength(), 2);
  assert.equal(host.getActive().title, 'Activo');

  // Desmonta el componente activo
  ac1.abort();
  assert.equal(await p1, false);
  assert.equal(host.getActive().title, 'Tercero estable');

  await host.confirm();
  assert.equal(await p3, true);
  host.unmount();
});

// 6. Desmontaje del proveedor (limpieza de suscriptores y cero promesas colgadas)
await test('Unmount del proveedor: resuelve promesas pendientes automáticamente para evitar bloqueos', async () => {
  const host = createMockDialogHost();

  const p1 = confirmDialog({ title: 'Pendiente 1' });
  const p2 = inputDialog({ title: 'Pendiente 2' });
  assert.equal(getDialogQueueLength(), 2);

  // Desmontar último suscriptor
  host.unmount();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, false);
  assert.equal(r2, null);
  assert.equal(getDialogQueueLength(), 0);
  assert.equal(getActiveDialog(), null);
});

// 7. Protección SSR sin suscriptores
await test('Protección SSR: sin window ni suscriptores resuelve inmediatamente sin dejar Promises colgadas', async () => {
  assert.equal(typeof window, 'undefined');
  const rConfirm = await confirmDialog({ title: 'SSR Confirm' });
  const rInput = await inputDialog({ title: 'SSR Input' });
  assert.equal(rConfirm, false);
  assert.equal(rInput, null);
  assert.equal(getDialogQueueLength(), 0);
});

// 8. Flujos destructivos controlados (100% mocks, 0 mutaciones reales)
await test('Flujo destructivo mock: suspender y reactivar acceso (cancelar = 0 calls, confirmar = 1 call)', async () => {
  const host = createMockDialogHost();
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: JSON.parse(opts.body) });
    return { ok: true, json: async () => ({ success: true }) };
  };

  async function runMemberAccessAction(action, confirmConfig) {
    const ok = await confirmDialog(confirmConfig);
    if (!ok) return 'cancelled';
    await mockFetch('/api/clientes/MOCK_ID/acceso', {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    return 'executed';
  }

  // Cancelar suspensión
  const cancelFlow = runMemberAccessAction('suspend', {
    title: '¿Suspender acceso al portal?',
    variant: 'warning',
  });
  host.pressEscape();
  assert.equal(await cancelFlow, 'cancelled');
  assert.equal(calls.length, 0);

  // Confirmar suspensión
  const suspendFlow = runMemberAccessAction('suspend', {
    title: '¿Suspender acceso al portal?',
    variant: 'warning',
  });
  await host.confirm();
  assert.equal(await suspendFlow, 'executed');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.action, 'suspend');

  // Confirmar reactivación
  const enableFlow = runMemberAccessAction('enable', {
    title: '¿Habilitar acceso al portal?',
    variant: 'default',
  });
  await host.confirm();
  assert.equal(await enableFlow, 'executed');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.action, 'enable');

  host.unmount();
});

await test('Flujo destructivo mock: eliminar registro de prueba y cancelar eliminación', async () => {
  const host = createMockDialogHost();
  let deleteCalls = 0;

  async function deleteRecord(id) {
    const ok = await confirmDialog({
      title: '¿Eliminar registro?',
      description: `Se eliminará ${id}.`,
      confirmText: 'Eliminar',
      variant: 'destructive',
      onConfirm: async () => {
        deleteCalls++;
      },
    });
    return ok;
  }

  // Cancelar eliminación
  const pCancel = deleteRecord('TEST_MOCK_1');
  host.cancel();
  assert.equal(await pCancel, false);
  assert.equal(deleteCalls, 0);

  // Confirmar eliminación con doble clic simultáneo
  const pDelete = deleteRecord('TEST_MOCK_2');
  await Promise.all([host.confirm(), host.confirm()]);
  assert.equal(await pDelete, true);
  assert.equal(deleteCalls, 1);

  host.unmount();
});

await test('Flujo destructivo mock: rechazar operación financiera con motivo (inputDialog)', async () => {
  const host = createMockDialogHost();
  const rejected = [];

  async function rejectAbono(cargoId, abonoId) {
    const reason = await inputDialog({
      title: 'Rechazar abono',
      label: 'Motivo del rechazo',
      multiline: true,
      variant: 'destructive',
    });
    if (reason === null) return 'cancelled';
    rejected.push({ cargoId, abonoId, reason });
    return 'rejected';
  }

  // Cancelar rechazo
  const pCancel = rejectAbono('CARGO_1', 'ABONO_1');
  host.pressEscape();
  assert.equal(await pCancel, 'cancelled');
  assert.equal(rejected.length, 0);

  // Confirmar rechazo con motivo
  const pReject = rejectAbono('CARGO_1', 'ABONO_2');
  await host.confirm('Comprobante ilegible');
  assert.equal(await pReject, 'rejected');
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason, 'Comprobante ilegible');

  host.unmount();
});

await test('Flujo destructivo mock: generar corrección de nómina (validación minLength=5 + cancelar + confirmar)', async () => {
  const host = createMockDialogHost();
  const corrections = [];

  async function createCorrection(nominaId) {
    const motivo = await inputDialog({
      title: 'Crear versión de corrección',
      label: 'Motivo de la corrección',
      required: true,
      minLength: 5,
      multiline: true,
      variant: 'warning',
    });
    if (!motivo || !motivo.trim()) return 'cancelled';
    corrections.push({ nominaId, motivo: motivo.trim() });
    return 'created';
  }

  // Intento con texto corto (< 5 chars) no cierra ni dispara POST; luego se cancela
  const p1 = createCorrection('NOM_MOCK_1');
  assert.equal(await host.confirm('abc'), 'validation_error');
  assert.equal(host.getError(), 'Debe tener al menos 5 caracteres.');
  assert.equal(corrections.length, 0);
  host.pressEscape();
  assert.equal(await p1, 'cancelled');
  assert.equal(corrections.length, 0);

  // Confirmar con motivo válido
  const p2 = createCorrection('NOM_MOCK_1');
  assert.equal(await host.confirm('Ajuste de horas trabajadas el viernes'), 'resolved');
  assert.equal(await p2, 'created');
  assert.equal(corrections.length, 1);
  assert.equal(corrections[0].motivo, 'Ajuste de horas trabajadas el viernes');

  host.unmount();
});

// 9. Verificación contractual de accesibilidad en GlobalFeedbackProvider.jsx y toast.js
await test('Accesibilidad y contrato DOM: roles dialog/alertdialog, aria-modal, aria-busy, aria-invalid, focus trap y móvil', async () => {
  const providerSrc = fs.readFileSync(
    path.resolve('src/components/ui/GlobalFeedbackProvider.jsx'),
    'utf8'
  );
  const toastSrc = fs.readFileSync(path.resolve('src/utils/toast.js'), 'utf8');

  // Diferencia dialog vs alertdialog
  assert.match(providerSrc, /info:\s*\{[\s\S]*?role:\s*'dialog'/);
  assert.match(providerSrc, /default:\s*\{[\s\S]*?role:\s*'dialog'/);
  assert.match(providerSrc, /warning:\s*\{[\s\S]*?role:\s*'alertdialog'/);
  assert.match(providerSrc, /destructive:\s*\{[\s\S]*?role:\s*'alertdialog'/);

  // Atributos ARIA y focus trap
  assert.ok(providerSrc.includes('aria-modal="true"'));
  assert.ok(providerSrc.includes('aria-busy={loading ? \'true\' : undefined}'));
  assert.ok(providerSrc.includes('aria-labelledby={titleId}'));
  assert.ok(providerSrc.includes('aria-describedby={dialog.description ? descId : undefined}'));
  assert.ok(providerSrc.includes('aria-invalid={inputError ? \'true\' : undefined}'));
  assert.ok(providerSrc.includes('!modalRef.current.contains(activeEl)'));
  assert.ok(providerSrc.includes('document.contains(prevEl)'));
  assert.ok(providerSrc.includes('max-h-[calc(100dvh-2rem)]'));

  // Toasts accesibles
  assert.match(toastSrc, /error:\s*\{[\s\S]*?role:\s*'alert'[\s\S]*?ariaLive:\s*'assertive'/);
  assert.match(toastSrc, /success:\s*\{[\s\S]*?role:\s*'status'[\s\S]*?ariaLive:\s*'polite'/);
  assert.ok(toastSrc.includes('aria-label="Cerrar notificación"'));
});

console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas.\n`);
if (failed > 0) {
  process.exit(1);
}
