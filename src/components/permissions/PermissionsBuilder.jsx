import React, { useState, useMemo } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Shield,
  ShieldAlert,
  Lock,
  CheckSquare,
  Square,
  Layers,
} from 'lucide-react';
import {
  PERMISSION_MODULES,
  ALL_PERMISSION_IDS,
  MASTER_ONLY_DELEGATION_IDS,
} from '../../../lib/permissions/catalog';
import {
  PERMISSION_TEMPLATES,
  getTemplateById,
  getTemplatePermissions,
  diffPermissionsFromTemplate,
} from '../../../lib/permissions/templates';
import {
  togglePermissionWithDependencies,
  buildAllPermissionsMap,
} from '../../../lib/permissions/resolver';

/**
 * Constructor visual de permisos por módulos y plantillas reutilizables.
 * Nunca incluye controles para asignar `isMaster`.
 */
export default function PermissionsBuilder({
  selectedTemplate = 'recepcion',
  permissions = {},
  onTemplateChange,
  onPermissionsChange,
  actorIsMaster = false,
  readOnlyMaster = false,
  disabled = false,
}) {
  const [expandedModules, setExpandedModules] = useState(() =>
    PERMISSION_MODULES.reduce((acc, mod, idx) => {
      acc[mod.id] = idx < 3; // Expandir primeros 3 módulos por defecto
      return acc;
    }, {})
  );

  const effectiveMap = useMemo(
    () => (readOnlyMaster ? buildAllPermissionsMap() : permissions || {}),
    [readOnlyMaster, permissions]
  );

  const selectedCount = useMemo(
    () => ALL_PERMISSION_IDS.filter((id) => effectiveMap[id] === true).length,
    [effectiveMap]
  );

  const diff = useMemo(
    () =>
      readOnlyMaster
        ? { added: [], removed: [], isCustomized: false }
        : diffPermissionsFromTemplate(effectiveMap, selectedTemplate),
    [readOnlyMaster, effectiveMap, selectedTemplate]
  );

  const isLocked = readOnlyMaster || disabled;

  const isPermissionLockedForActor = (permId) => {
    if (isLocked) return true;
    if (!actorIsMaster && MASTER_ONLY_DELEGATION_IDS.includes(permId)) {
      return true;
    }
    return false;
  };

  const handleSelectTemplate = (templateId) => {
    if (isLocked) return;
    const tplPerms = getTemplatePermissions(templateId);
    // Si actor no es MASTER, no permitir activar permisos reservados a MASTER desde una plantilla
    if (!actorIsMaster) {
      MASTER_ONLY_DELEGATION_IDS.forEach((restrictedId) => {
        if (effectiveMap[restrictedId]) {
          tplPerms[restrictedId] = true;
        } else {
          delete tplPerms[restrictedId];
        }
      });
    }
    onTemplateChange?.(templateId);
    onPermissionsChange?.(tplPerms);
  };

  const handleTogglePermission = (permId) => {
    if (isPermissionLockedForActor(permId)) return;
    const currentlyOn = effectiveMap[permId] === true;
    const next = togglePermissionWithDependencies(effectiveMap, permId, !currentlyOn);
    // Proteger permisos reservados si actor no es MASTER
    if (!actorIsMaster) {
      MASTER_ONLY_DELEGATION_IDS.forEach((restrictedId) => {
        if (effectiveMap[restrictedId]) next[restrictedId] = true;
        else delete next[restrictedId];
      });
    }
    onPermissionsChange?.(next);
  };

  const handleToggleModule = (mod, shouldSelectAll) => {
    if (isLocked) return;
    let next = { ...effectiveMap };
    mod.permissions.forEach((perm) => {
      if (isPermissionLockedForActor(perm.id)) return;
      next = togglePermissionWithDependencies(next, perm.id, shouldSelectAll);
    });
    if (!actorIsMaster) {
      MASTER_ONLY_DELEGATION_IDS.forEach((restrictedId) => {
        if (effectiveMap[restrictedId]) next[restrictedId] = true;
        else delete next[restrictedId];
      });
    }
    onPermissionsChange?.(next);
  };

  const toggleExpanded = (moduleId) => {
    setExpandedModules((prev) => ({
      ...prev,
      [moduleId]: !prev[moduleId],
    }));
  };

  const setAllExpanded = (expanded) => {
    const next = {};
    PERMISSION_MODULES.forEach((m) => {
      next[m.id] = expanded;
    });
    setExpandedModules(next);
  };

  const handleClearAll = () => {
    if (isLocked) return;
    const next = {};
    if (!actorIsMaster) {
      MASTER_ONLY_DELEGATION_IDS.forEach((restrictedId) => {
        if (effectiveMap[restrictedId]) next[restrictedId] = true;
      });
    }
    onPermissionsChange?.(next);
  };

  const currentTpl = getTemplateById(selectedTemplate);

  return (
    <div className="space-y-5">
      {readOnlyMaster && (
        <div className="p-4 rounded-xl bg-[#1c4040] text-white flex items-start gap-3">
          <Lock className="w-5 h-5 text-[#c2ef03] shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Cuenta MASTER protegida</p>
            <p className="text-xs text-gray-200 mt-0.5">
              Esta cuenta posee acceso total garantizado a todos los módulos y acciones. No es posible modificar ni revocar sus permisos desde esta interfaz.
            </p>
          </div>
        </div>
      )}

      {/* Selector de plantillas reutilizables */}
      {!readOnlyMaster && (
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
            <label className="text-sm font-semibold text-gray-800 flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#1c4040]" />
              Plantilla inicial de permisos
            </label>
            {diff.isCustomized && currentTpl && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                Personalizado respecto a {currentTpl.name} (+{diff.added.length} / -{diff.removed.length})
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {PERMISSION_TEMPLATES.map((tpl) => {
              const isSelected = selectedTemplate === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  disabled={isLocked}
                  onClick={() => handleSelectTemplate(tpl.id)}
                  className={`text-left p-3.5 rounded-xl border-2 transition-all min-h-[76px] ${
                    isSelected
                      ? 'border-[#1c4040] bg-[#f4f8f8] shadow-sm'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  } ${isLocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-gray-900">{tpl.name}</span>
                    {isSelected && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#1c4040] text-[#c2ef03]">
                        Base
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-gray-600 mt-1 leading-snug">
                    {tpl.description}
                  </p>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-gray-500 mt-2">
            Al seleccionar una plantilla se copian sus permisos iniciales al empleado. Después puedes marcar o desmarcar cualquier permiso individual sin afectar la plantilla ni a otros empleados.
          </p>
        </div>
      )}

      {/* Barra de resumen y controles */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-gray-50 border border-gray-200 rounded-xl px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Shield className="w-5 h-5 text-[#1c4040]" />
          <span className="text-sm font-bold text-gray-900">
            {selectedCount} de {ALL_PERMISSION_IDS.length} permisos seleccionados
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAllExpanded(true)}
            className="text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-white border border-gray-300 text-gray-700 hover:bg-gray-100"
          >
            Expandir todo
          </button>
          <button
            type="button"
            onClick={() => setAllExpanded(false)}
            className="text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-white border border-gray-300 text-gray-700 hover:bg-gray-100"
          >
            Contraer todo
          </button>
          {!readOnlyMaster && (
            <button
              type="button"
              onClick={handleClearAll}
              disabled={isLocked}
              className="text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-white border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50"
            >
              Limpiar selección
            </button>
          )}
        </div>
      </div>

      {/* Acordeones por módulo */}
      <div className="space-y-2.5">
        {PERMISSION_MODULES.map((mod) => {
          const isOpen = expandedModules[mod.id] === true;
          const activeInMod = mod.permissions.filter((p) => effectiveMap[p.id] === true).length;
          const totalInMod = mod.permissions.length;
          const allSelected = activeInMod === totalInMod;

          return (
            <div
              key={mod.id}
              className="border border-gray-200 rounded-xl overflow-hidden bg-white"
            >
              <div className="flex items-center justify-between gap-2 px-4 py-3 bg-gray-50/80 border-b border-gray-100">
                <button
                  type="button"
                  onClick={() => toggleExpanded(mod.id)}
                  className="flex items-center gap-2.5 flex-1 min-w-0 text-left min-h-[36px]"
                >
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-gray-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-gray-900">{mod.label}</span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          activeInMod > 0
                            ? 'bg-[#e8f2f2] text-[#1c4040]'
                            : 'bg-gray-200 text-gray-600'
                        }`}
                      >
                        {activeInMod}/{totalInMod}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-500 truncate">{mod.description}</p>
                  </div>
                </button>

                {!readOnlyMaster && (
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => handleToggleModule(mod, !allSelected)}
                    aria-label={`${allSelected ? 'Deseleccionar' : 'Seleccionar'} todos los permisos de ${mod.label}`}
                    title={allSelected ? `Deseleccionar ${mod.label}` : `Seleccionar todo en ${mod.label}`}
                    className="flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 shrink-0 disabled:opacity-50"
                  >
                    {allSelected ? (
                      <>
                        <Square className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Deseleccionar</span>
                      </>
                    ) : (
                      <>
                        <CheckSquare className="w-3.5 h-3.5 text-[#1c4040]" />
                        <span className="hidden sm:inline">Seleccionar todo</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {isOpen && (
                <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {mod.permissions.map((perm) => {
                    const checked = effectiveMap[perm.id] === true;
                    const lockedPerm = isPermissionLockedForActor(perm.id);

                    return (
                      <label
                        key={perm.id}
                        className={`flex items-start gap-3 p-3 rounded-xl border transition-colors min-h-[56px] ${
                          checked
                            ? perm.sensitive
                              ? 'border-amber-300 bg-amber-50/40'
                              : 'border-[#1c4040]/40 bg-[#f4f8f8]/70'
                            : 'border-gray-200 bg-white hover:border-gray-300'
                        } ${lockedPerm ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={lockedPerm}
                          onChange={() => handleTogglePermission(perm.id)}
                          className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#1c4040] focus:ring-[#1c4040]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-semibold text-gray-900">
                              {perm.label}
                            </span>
                            {perm.sensitive && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                <ShieldAlert className="w-3 h-3" />
                                Sensible
                              </span>
                            )}
                            {!actorIsMaster && MASTER_ONLY_DELEGATION_IDS.includes(perm.id) && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-600">
                                <Lock className="w-2.5 h-2.5" />
                                Solo MASTER
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-500 mt-0.5 leading-snug">
                            {perm.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
