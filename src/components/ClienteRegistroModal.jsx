'use client';

import React from 'react';
import { X } from 'lucide-react';
import ClienteFormulario from './ClienteFormulario';

/**
 * Wrapper unificado que delega completamente a `ClienteFormulario`
 * para garantizar que cualquier alta de miembro exija credenciales y pase por
 * `POST /api/clientes/crear-miembro`.
 */
const ClienteRegistroModal = ({ isOpen, onClose, onSuccess, cliente = null, mode = 'create' }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">
            {mode === 'edit' ? 'Editar Miembro' : 'Nuevo Miembro'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-gray-500 hover:bg-gray-200"
            aria-label="Cerrar modal"
          >
            <X size={20} />
          </button>
        </div>
        <div className="p-4 sm:p-6 overflow-y-auto flex-1">
          <ClienteFormulario
            mode={mode}
            clienteId={cliente?.id || null}
            initialData={cliente}
            showHeader={false}
            onSuccess={(savedId, data) => {
              onSuccess?.(savedId, data);
              onClose?.();
            }}
            onCancel={onClose}
          />
        </div>
      </div>
    </div>
  );
};

export default ClienteRegistroModal;
