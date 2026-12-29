'use client';

import React, { useState, useRef, useMemo } from 'react';
import { useRouter } from 'next/router';
import Image from 'next/image';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowLeft,
  faUpload,
  faCamera,
  faUser,
  faEnvelope as faMail,
  faFileText,
  faBriefcase,
  faSave,
  faX,
  faKey,
  faShieldAlt,
  faCheckCircle,
  faClock,
} from '@fortawesome/free-solid-svg-icons';
import { storage } from '../../lib/firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { showSuccessToast, showErrorToast } from '../utils/toast';
import { confirmDialog } from '../utils/dialogs';
import useAuthStore from '../store/authStore';
import PasswordInputField from './auth/PasswordInputField';
import PermissionsBuilder from './permissions/PermissionsBuilder';
import CoachScheduleEditor from './directorio/CoachScheduleEditor';
import { getTemplateById, getTemplatePermissions } from '../../lib/permissions/templates';
import { ALL_PERMISSION_IDS, PERMISSION_MODULES } from '../../lib/permissions/catalog';
import { validateCustomPassword } from '../../lib/permissions/passwordValidation';
import {
  isCoachEmployee,
  createEmptySchedule,
  normalizeCoachSchedule,
  validateCoachSchedule,
  hasScheduleChanged,
  hasConfiguredSchedule,
} from '../../lib/schedules/coachSchedule';

export default function DirectorioForm({ profesional = null, mode = 'create', accountSummary = null }) {
  const router = useRouter();
  const fileInputRef = useRef(null);
  const { isMaster: actorIsMaster, hasAccess } = useAuthStore();
  const canManagePermissions = actorIsMaster || hasAccess('directorio.managePermissions');
  const canCreateSchedule =
    actorIsMaster || hasAccess('directorio.schedules.create') || hasAccess('directorio.schedules.edit');
  const canEditSchedule = actorIsMaster || hasAccess('directorio.schedules.edit');

  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});

  // Identificador de operación para idempotencia al reintentar el alta
  const operationIdRef = useRef(
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );

  const [formData, setFormData] = useState({
    foto: profesional?.foto || '',
    fotoFile: null,
    fotoPreview: profesional?.foto || '',
    nombre: profesional?.nombre || '',
    apellidoPaterno: profesional?.apellidoPaterno || '',
    apellidoMaterno: profesional?.apellidoMaterno || '',
    puesto: profesional?.puesto || '',
    abreviaturaEstudio: profesional?.abreviaturaEstudio || '',
    email: profesional?.email || '',
    telefonoContacto: profesional?.telefonoContacto || profesional?.telefono || '',
    cedulaProfesional: profesional?.cedulaProfesional || '',
    especialidad: profesional?.especialidad || '',
    area: profesional?.area || '',
    tipo: profesional?.tipo || 'Staff',
    status: profesional?.status || 'active',
    observaciones: profesional?.observaciones || '',
  });

  // Credenciales obligatorias en modo create (NO hay toggle para crear sin cuenta)
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Permisos individuales (plantilla inicial: Recepción en alta; actual en edición)
  const initialTemplate =
    mode === 'edit'
      ? accountSummary?.permissionTemplate || profesional?.permissionTemplate || 'recepcion'
      : 'recepcion';
  const [permissionTemplate, setPermissionTemplate] = useState(initialTemplate);
  const [permissions, setPermissions] = useState(() => {
    if (mode === 'edit' && accountSummary?.permissions) {
      return { ...accountSummary.permissions };
    }
    return getTemplatePermissions('recepcion');
  });

  // Horario laboral habitual (exclusivo para puesto Coach; preserva historial si vuelve a ser Coach)
  const [horarioLaboral, setHorarioLaboral] = useState(() =>
    profesional?.horarioLaboral
      ? normalizeCoachSchedule(profesional.horarioLaboral)
      : createEmptySchedule()
  );
  const [showScheduleErrors, setShowScheduleErrors] = useState(false);
  const [scheduleDayErrors, setScheduleDayErrors] = useState({});

  const isCoach = isCoachEmployee({ tipo: formData.tipo });
  const showScheduleSection =
    isCoach && (mode === 'create' ? canCreateSchedule : canEditSchedule);

  const activePermissionCount = useMemo(
    () => ALL_PERMISSION_IDS.filter((id) => permissions[id] === true).length,
    [permissions]
  );

  const enabledModuleLabels = useMemo(() => {
    return PERMISSION_MODULES.filter((mod) =>
      mod.permissions.some((p) => permissions[p.id] === true)
    ).map((m) => m.label);
  }, [permissions]);

  const handleInputChange = (field, value) => {
    setFormData((prev) => ({
      ...prev,
      [field]: value,
    }));
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: '' }));
    }
  };

  const handleFileUpload = (event) => {
    const file = event.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      showErrorToast('Por favor selecciona una imagen válida');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      showErrorToast('La imagen no debe exceder 5MB');
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      setFormData((prev) => ({
        ...prev,
        fotoFile: file,
        fotoPreview: e.target.result,
      }));
    };
    reader.readAsDataURL(file);
  };

  const uploadImageToStorage = async (file) => {
    try {
      setUploading(true);
      const fileName = `${Date.now()}_${file.name}`;
      const storageRef = ref(storage, `directorio/${fileName}`);
      const snapshot = await uploadBytes(storageRef, file);
      return await getDownloadURL(snapshot.ref);
    } catch (error) {
      console.error('Error uploading image:', error);
      throw error;
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const errors = {};

    if (!formData.nombre.trim()) errors.nombre = 'El nombre es requerido.';
    if (!formData.apellidoPaterno.trim()) errors.apellidoPaterno = 'El apellido paterno es requerido.';

    const cleanEmail = formData.email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      errors.email = 'Ingresa un correo electrónico válido.';
    }

    if (mode === 'create') {
      const pwCheck = validateCustomPassword(password, confirmPassword, cleanEmail);
      if (!pwCheck.valid) {
        if (!pwCheck.requirements.matchesConfirm && confirmPassword.length > 0) {
          errors.confirmPassword = 'La confirmación de contraseña no coincide.';
        }
        const firstNonMatchErr = pwCheck.errors.find((msg) => !msg.includes('confirmación'));
        if (firstNonMatchErr) errors.password = firstNonMatchErr;
        if (!errors.password && !errors.confirmPassword) {
          errors.password = pwCheck.errors[0];
        }
      }
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      showErrorToast(Object.values(errors)[0]);
      return;
    }

    // Validar horario laboral habitual únicamente si el empleado es Coach y la sección está habilitada
    let normalizedScheduleToSend = null;
    const scheduleWasModified =
      mode === 'edit' &&
      isCoach &&
      canEditSchedule &&
      hasScheduleChanged(profesional?.horarioLaboral, horarioLaboral);

    if (showScheduleSection) {
      const scheduleCheck = validateCoachSchedule(horarioLaboral);
      if (!scheduleCheck.valid) {
        setShowScheduleErrors(true);
        setScheduleDayErrors(scheduleCheck.dayErrors || {});
        showErrorToast(scheduleCheck.errors[0]);
        return;
      }
      setShowScheduleErrors(false);
      setScheduleDayErrors({});
      if (mode === 'create') {
        normalizedScheduleToSend = hasConfiguredSchedule(scheduleCheck.normalized)
          ? scheduleCheck.normalized
          : null;
      } else if (scheduleWasModified) {
        normalizedScheduleToSend = scheduleCheck.normalized;
      }
    }

    if (mode === 'edit' && scheduleWasModified) {
      const confirmed = await confirmDialog({
        title: '¿Actualizar horario laboral?',
        description: 'Se actualizará el horario laboral habitual de este coach. ¿Deseas guardar el cambio?',
        confirmText: 'Guardar cambio',
        variant: 'default',
      });
      if (!confirmed) return;
    }

    try {
      setLoading(true);
      setFieldErrors({});

      let photoURL = formData.foto;
      if (formData.fotoFile) {
        photoURL = await uploadImageToStorage(formData.fotoFile);
      }

      if (mode === 'edit' && profesional?.id) {
        // 1. Actualizar datos laborales vía API segura
        const res = await fetch(`/api/directorio/${profesional.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nombre: formData.nombre,
            apellidoPaterno: formData.apellidoPaterno,
            apellidoMaterno: formData.apellidoMaterno,
            email: cleanEmail,
            telefonoContacto: formData.telefonoContacto,
            puesto: formData.puesto,
            abreviaturaEstudio: formData.abreviaturaEstudio,
            cedulaProfesional: formData.cedulaProfesional,
            especialidad: formData.especialidad,
            area: formData.area,
            tipo: formData.tipo,
            foto: photoURL || '',
            status: formData.status,
            observaciones: formData.observaciones,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'No se pudo actualizar el empleado.');
        }

        // 2. Si tiene cuenta vinculada y actor puede gestionar permisos (y no es MASTER), guardar permisos
        if (
          profesional.userId &&
          canManagePermissions &&
          !accountSummary?.isMaster
        ) {
          const permRes = await fetch(`/api/usuarios/${profesional.userId}/permisos`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              permissionTemplate,
              permissions,
            }),
          });
          const permData = await permRes.json().catch(() => ({}));
          if (!permRes.ok || !permData.success) {
            throw new Error(
              permData.error || 'Datos laborales guardados, pero no se pudieron actualizar los permisos.'
            );
          }
        }

        // 3. Si es Coach y su horario cambió, actualizarlo mediante su endpoint independiente
        if (scheduleWasModified && normalizedScheduleToSend) {
          const schedRes = await fetch(`/api/directorio/${profesional.id}/horario`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              horarioLaboral: normalizedScheduleToSend,
            }),
          });
          const schedData = await schedRes.json().catch(() => ({}));
          if (!schedRes.ok || !schedData.success) {
            throw new Error(
              schedData.error || 'Datos laborales guardados, pero no se pudo actualizar el horario laboral.'
            );
          }
        }

        showSuccessToast('Empleado actualizado exitosamente');
        router.push(`/directorio/${profesional.id}`);
        return;
      }

      // MODO CREATE: Alta unificada (Auth + users + directorio + auditoría)
      const createPayload = {
        operationId: operationIdRef.current,
        nombre: formData.nombre,
        apellidoPaterno: formData.apellidoPaterno,
        apellidoMaterno: formData.apellidoMaterno,
        email: cleanEmail,
        password,
        confirmPassword,
        telefonoContacto: formData.telefonoContacto,
        puesto: formData.puesto,
        abreviaturaEstudio: formData.abreviaturaEstudio,
        cedulaProfesional: formData.cedulaProfesional,
        especialidad: formData.especialidad,
        area: formData.area,
        tipo: formData.tipo,
        foto: photoURL || '',
        observaciones: formData.observaciones,
        permissionTemplate,
        permissions,
      };
      if (isCoach && normalizedScheduleToSend) {
        createPayload.horarioLaboral = normalizedScheduleToSend;
      }

      const createRes = await fetch('/api/directorio/crear-personal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createPayload),
      });

      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createData.success) {
        if (createRes.status === 409) {
          setFieldErrors((prev) => ({ ...prev, email: createData.error }));
        }
        throw new Error(createData.error || 'Error al registrar el empleado y su cuenta.');
      }

      // Limpiar contraseñas de memoria inmediatamente tras el alta
      setPassword('');
      setConfirmPassword('');
      showSuccessToast('Personal interno y cuenta de acceso creados exitosamente');
      router.push(`/directorio/${createData.directorioId}`);
    } catch (error) {
      showErrorToast(error.message || 'Error al guardar el registro.');
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    const hasChanges =
      formData.nombre !== (profesional?.nombre || '') ||
      formData.apellidoPaterno !== (profesional?.apellidoPaterno || '') ||
      formData.email !== (profesional?.email || '') ||
      formData.fotoFile !== null ||
      password.length > 0;

    if (hasChanges) {
      const confirmCancel = await confirmDialog({
        title: '¿Cancelar cambios?',
        description: 'Se perderán los cambios sin guardar.',
        confirmText: 'Sí, cancelar',
        cancelText: 'Seguir editando',
        variant: 'warning',
      });
      if (!confirmCancel) return;
    }

    if (mode === 'edit' && profesional?.id) {
      router.push(`/directorio/${profesional.id}`);
    } else {
      router.push('/directorio');
    }
  };

  const currentTplName = getTemplateById(permissionTemplate)?.name || 'Personalizado';

  return (
    <>
      <header className="bg-white border-b border-gray-200">
        <div className="px-6 py-5">
          <button
            type="button"
            onClick={handleCancel}
            className="flex items-center gap-2 text-[#1c4040] hover:underline font-semibold mb-3 text-sm"
          >
            <FontAwesomeIcon icon={faArrowLeft} className="w-4 h-4" />
            Cancelar y Volver
          </button>

          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">
              {mode === 'edit' ? 'Editar Personal Interno' : 'Nuevo Personal Interno'}
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              {mode === 'edit'
                ? 'Actualiza la información laboral, estado y permisos individuales del empleado.'
                : 'Registra al empleado, define su contraseña inicial y configura exactamente sus permisos de acceso.'}
            </p>
          </div>
        </div>
      </header>

      <main className="container mx-auto py-6 sm:py-8 px-4 sm:px-6 max-w-5xl">
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* SECCIÓN 1: DATOS PERSONALES Y LABORALES */}
          <section className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 sm:p-8 space-y-6">
            <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
              <div className="w-9 h-9 rounded-xl bg-[#e8f2f2] text-[#1c4040] flex items-center justify-center font-bold text-sm">
                1
              </div>
              <div>
                <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                  <FontAwesomeIcon icon={faUser} className="w-4 h-4 text-[#1c4040]" />
                  Datos personales y laborales
                </h2>
                <p className="text-xs text-gray-500">Información de perfil y contacto del empleado.</p>
              </div>
            </div>

            {/* Fotografía */}
            <div className="flex flex-col sm:flex-row items-center gap-5">
              {formData.fotoPreview ? (
                <div className="relative w-24 h-24 shrink-0">
                  <Image
                    src={formData.fotoPreview}
                    alt="Preview"
                    fill
                    className="rounded-full object-cover shadow border-2 border-[#1c4040]/30"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setFormData((prev) => ({
                        ...prev,
                        fotoFile: null,
                        fotoPreview: '',
                      }))
                    }
                    className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full p-1.5 hover:bg-red-600"
                    aria-label="Quitar fotografía"
                  >
                    <FontAwesomeIcon icon={faX} className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <div className="w-24 h-24 shrink-0 rounded-full bg-[#e8f2f2] flex items-center justify-center border-2 border-dashed border-[#1c4040]/30">
                  <FontAwesomeIcon icon={faCamera} className="w-8 h-8 text-[#1c4040]/60" />
                </div>
              )}

              <div className="text-center sm:text-left">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  accept="image/*"
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading || loading}
                  className="px-4 py-2 bg-[#1c4040] text-white text-sm font-semibold rounded-lg hover:bg-[#143030] transition-colors inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <FontAwesomeIcon icon={faUpload} className="w-3.5 h-3.5 text-[#c2ef03]" />
                  {uploading ? 'Subiendo...' : 'Subir fotografía'}
                </button>
                <p className="text-xs text-gray-500 mt-1.5">JPG o PNG. Máximo 5MB (opcional).</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Nombre *</label>
                <input
                  type="text"
                  value={formData.nombre}
                  onChange={(e) => handleInputChange('nombre', e.target.value)}
                  required
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Ej: Ana"
                />
                {fieldErrors.nombre && <p className="mt-1 text-xs text-red-600">{fieldErrors.nombre}</p>}
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Apellido Paterno *</label>
                <input
                  type="text"
                  value={formData.apellidoPaterno}
                  onChange={(e) => handleInputChange('apellidoPaterno', e.target.value)}
                  required
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Ej: García"
                />
                {fieldErrors.apellidoPaterno && (
                  <p className="mt-1 text-xs text-red-600">{fieldErrors.apellidoPaterno}</p>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Apellido Materno</label>
                <input
                  type="text"
                  value={formData.apellidoMaterno}
                  onChange={(e) => handleInputChange('apellidoMaterno', e.target.value)}
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Ej: López"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Teléfono de contacto</label>
                <input
                  type="tel"
                  value={formData.telefonoContacto}
                  onChange={(e) => handleInputChange('telefonoContacto', e.target.value)}
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Ej: 222-123-4567"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Puesto / Cargo</label>
                <input
                  type="text"
                  value={formData.puesto}
                  onChange={(e) => handleInputChange('puesto', e.target.value)}
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Ej: Coach, Recepcionista, Fisioterapeuta"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Tipo</label>
                <select
                  value={formData.tipo}
                  onChange={(e) => handleInputChange('tipo', e.target.value)}
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                >
                  <option value="Staff">Staff</option>
                  <option value="Coach">Coach</option>
                  <option value="Recepción">Recepción</option>
                  <option value="Médico">Médico / Clínico</option>
                  <option value="Finanzas">Finanzas</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Especialidad</label>
                <input
                  type="text"
                  value={formData.especialidad}
                  onChange={(e) => handleInputChange('especialidad', e.target.value)}
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Ej: Boxeo, Funcional, Fisioterapia"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Área</label>
                <input
                  type="text"
                  value={formData.area}
                  onChange={(e) => handleInputChange('area', e.target.value)}
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Ej: Entrenamiento, Recepción, Clínica"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Abreviatura estudio</label>
                <input
                  type="text"
                  value={formData.abreviaturaEstudio}
                  onChange={(e) => handleInputChange('abreviaturaEstudio', e.target.value)}
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Ej: Lic., Dr., Coach"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Cédula profesional</label>
                <input
                  type="text"
                  value={formData.cedulaProfesional}
                  onChange={(e) => handleInputChange('cedulaProfesional', e.target.value)}
                  disabled={loading}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                  placeholder="Opcional"
                />
              </div>

              {mode === 'edit' && (
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1.5">Estado</label>
                  <select
                    value={formData.status}
                    onChange={(e) => handleInputChange('status', e.target.value)}
                    disabled={loading || accountSummary?.isMaster}
                    className="w-full px-4 py-2.5 border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#1c4040] disabled:bg-gray-100"
                  >
                    <option value="active">Activo</option>
                    <option value="inactive">Inactivo</option>
                  </select>
                </div>
              )}
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5 flex items-center gap-2">
                <FontAwesomeIcon icon={faFileText} className="w-3.5 h-3.5 text-gray-500" />
                Observaciones
              </label>
              <textarea
                value={formData.observaciones}
                onChange={(e) => handleInputChange('observaciones', e.target.value)}
                rows={3}
                disabled={loading}
                className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040]"
                placeholder="Notas laborales o comentarios adicionales..."
              />
            </div>
          </section>

          {/* SECCIÓN ADICIONAL (SOLO COACH): HORARIO LABORAL HABITUAL */}
          {showScheduleSection && (
            <section className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 sm:p-8 space-y-5">
              <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
                <div className="w-9 h-9 rounded-xl bg-[#e8f2f2] text-[#1c4040] flex items-center justify-center font-bold text-sm">
                  <FontAwesomeIcon icon={faClock} className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-gray-900">
                    Horario laboral habitual
                  </h2>
                  <p className="text-xs text-gray-500">
                    Configura los días y horarios en los que este entrenador trabaja normalmente.
                  </p>
                </div>
              </div>

              <CoachScheduleEditor
                value={horarioLaboral}
                onChange={(next) => {
                  setHorarioLaboral(next);
                  if (Object.keys(scheduleDayErrors).length > 0) {
                    setScheduleDayErrors({});
                  }
                }}
                disabled={loading}
                showValidationErrors={showScheduleErrors}
                externalDayErrors={scheduleDayErrors}
              />
            </section>
          )}

          {/* SECCIÓN 2: CREDENCIALES DE ACCESO (OBLIGATORIAS EN ALTA) */}
          <section className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 sm:p-8 space-y-5">
            <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
              <div className="w-9 h-9 rounded-xl bg-[#e8f2f2] text-[#1c4040] flex items-center justify-center font-bold text-sm">
                2
              </div>
              <div>
                <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                  <FontAwesomeIcon icon={faKey} className="w-4 h-4 text-[#1c4040]" />
                  Credenciales de acceso al sistema
                </h2>
                <p className="text-xs text-gray-500">
                  {mode === 'create'
                    ? 'Todo empleado registrado en Directorio obtiene una cuenta obligatoria de Firebase Authentication con la contraseña definida aquí.'
                    : 'Correo vinculado a la ficha del empleado. La recuperación de contraseña se realiza desde la ficha de detalle.'}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5">
                <FontAwesomeIcon icon={faMail} className="w-3.5 h-3.5 text-gray-400" />
                Correo electrónico de acceso *
              </label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => handleInputChange('email', e.target.value)}
                required
                disabled={loading || (mode === 'edit' && Boolean(profesional?.userId))}
                className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040] disabled:bg-gray-100 disabled:text-gray-600"
                placeholder="empleado@eliseos.mx"
              />
              {fieldErrors.email && <p className="mt-1 text-xs text-red-600 font-medium">{fieldErrors.email}</p>}
              {mode === 'edit' && profesional?.userId && (
                <p className="text-[11px] text-gray-500 mt-1">
                  El correo de acceso está vinculado al UID de Firebase Authentication y no se edita desde aquí.
                </p>
              )}
            </div>

            {mode === 'create' && (
              <PasswordInputField
                password={password}
                confirmPassword={confirmPassword}
                onPasswordChange={(val) => {
                  setPassword(val);
                  if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: '' }));
                }}
                onConfirmPasswordChange={(val) => {
                  setConfirmPassword(val);
                  if (fieldErrors.confirmPassword) setFieldErrors((p) => ({ ...p, confirmPassword: '' }));
                }}
                email={formData.email}
                disabled={loading}
                passwordError={fieldErrors.password}
                confirmError={fieldErrors.confirmPassword}
              />
            )}
          </section>

          {/* SECCIÓN 3: PERMISOS DE ACCESO AL SISTEMA */}
          {(mode === 'create' || (mode === 'edit' && profesional?.userId)) && (
            <section className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 sm:p-8 space-y-5">
              <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
                <div className="w-9 h-9 rounded-xl bg-[#e8f2f2] text-[#1c4040] flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <div>
                  <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                    <FontAwesomeIcon icon={faShieldAlt} className="w-4 h-4 text-[#1c4040]" />
                    Permisos de acceso al sistema
                  </h2>
                  <p className="text-xs text-gray-500">
                    Elige una plantilla inicial y personaliza los permisos individuales del empleado por módulo.
                  </p>
                </div>
              </div>

              <PermissionsBuilder
                selectedTemplate={permissionTemplate}
                permissions={permissions}
                onTemplateChange={setPermissionTemplate}
                onPermissionsChange={setPermissions}
                actorIsMaster={actorIsMaster}
                readOnlyMaster={Boolean(accountSummary?.isMaster)}
                disabled={loading || (mode === 'edit' && !canManagePermissions)}
              />
            </section>
          )}

          {/* RESUMEN FINAL ANTES DE GUARDAR */}
          {mode === 'create' && (
            <section className="bg-[#f4f8f8] border border-[#c6dfdf] rounded-2xl p-6 space-y-3">
              <h3 className="text-sm font-bold text-[#1c4040] uppercase tracking-wider flex items-center gap-2">
                <FontAwesomeIcon icon={faCheckCircle} className="w-4 h-4" />
                Resumen del alta
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                <div className="bg-white rounded-xl p-3 border border-gray-200">
                  <p className="text-[11px] text-gray-500 font-semibold">Empleado</p>
                  <p className="font-bold text-gray-900 truncate">
                    {[formData.nombre, formData.apellidoPaterno].filter(Boolean).join(' ') || 'Sin nombre'}
                  </p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-gray-200">
                  <p className="text-[11px] text-gray-500 font-semibold">Correo de acceso</p>
                  <p className="font-bold text-gray-900 truncate">{formData.email || 'Pendiente'}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-gray-200">
                  <p className="text-[11px] text-gray-500 font-semibold">Plantilla base</p>
                  <p className="font-bold text-gray-900 truncate">{currentTplName}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-gray-200">
                  <p className="text-[11px] text-gray-500 font-semibold">Permisos activos</p>
                  <p className="font-bold text-[#1c4040]">
                    {activePermissionCount} de {ALL_PERMISSION_IDS.length}
                  </p>
                </div>
              </div>
              {enabledModuleLabels.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {enabledModuleLabels.map((lbl) => (
                    <span
                      key={lbl}
                      className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white border border-[#c6dfdf] text-[#1c4040]"
                    >
                      {lbl}
                    </span>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Barra de acciones */}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={handleCancel}
              disabled={loading || uploading}
              className="px-6 py-3 border border-gray-300 bg-white text-gray-700 rounded-xl hover:bg-gray-50 transition-colors font-semibold disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading || uploading}
              className="px-7 py-3 bg-[#1c4040] hover:bg-[#143030] text-white rounded-xl transition-colors font-semibold flex items-center justify-center gap-2 shadow-md disabled:opacity-50"
            >
              {loading ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-[#c2ef03]"></div>
                  {mode === 'edit' ? 'Guardando cambios...' : 'Creando cuenta y ficha...'}
                </>
              ) : (
                <>
                  <FontAwesomeIcon icon={faSave} className="w-4 h-4 text-[#c2ef03]" />
                  {mode === 'edit' ? 'Guardar Cambios' : 'Crear Empleado y Acceso'}
                </>
              )}
            </button>
          </div>
        </form>
      </main>
    </>
  );
}
