import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/router';
import {
  X,
  Check,
  User,
  Mail,
  Phone,
  FileText,
  Camera,
  Calendar,
  Users,
  ArrowLeft,
  Save,
  Activity,
  MapPin,
  KeyRound
} from 'lucide-react';
import { db, storage } from '../../lib/firebase';
import { collection, getDocs, doc, getDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { invalidateClientesCache } from './dashboard/ClientesContent';
import PasswordInputField from './auth/PasswordInputField';
import { validateCustomPassword } from '../../lib/permissions/passwordValidation';
import { showSuccessToast, showErrorToast } from '../utils/toast';
import { confirmDialog } from '../utils/dialogs';

/**
 * Componente de formulario reutilizable para crear y editar clientes
 * @param {Object} props
 * @param {string} props.mode - 'create' o 'edit'
 * @param {string} props.clienteId - ID del cliente (requerido en modo edit)
 * @param {Object} props.initialData - Datos iniciales del cliente (opcional, útil en modo edit)
 * @param {Function} props.onSuccess - Callback ejecutado después de guardar exitosamente
 * @param {Function} props.onCancel - Callback ejecutado al cancelar
 * @param {boolean} props.showHeader - Mostrar encabezado del formulario (default: true)
 */
export default function ClienteFormulario({
  mode = 'create',
  clienteId = null,
  initialData = null,
  onSuccess,
  onCancel,
  showHeader = true
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [profesionales, setProfesionales] = useState([]);
  const [loadingProfesionales, setLoadingProfesionales] = useState(true);
  const [loadingCliente, setLoadingCliente] = useState(mode === 'edit');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const fileInputRef = useRef(null);
  const operationIdRef = useRef(
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `cli-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );

  const [formData, setFormData] = useState({
    foto: '',
    fotoFile: null,
    fotoPreview: '',
    nombre: '',
    apellidoPaterno: '',
    apellidoMaterno: '',
    edad: '',
    fechaNacimiento: '',
    ocupacion: '',
    genero: '',
    ladoDominante: '',
    telefonoContacto: '',
    telefonoEmergencia: '',
    nombreContactoEmergencia: '',
    email: '',
    plataformaFitness: '',
    otraPlataforma: '',
    responsable: '',
    responsableId: ''
  });

  // Cargar datos del cliente en modo edición
  useEffect(() => {
    const loadClienteData = async () => {
      if (mode === 'edit' && clienteId) {
        try {
          setLoadingCliente(true);

          // Si se proporcionaron datos iniciales, usarlos
          if (initialData) {
            setFormData({
              foto: initialData.foto || '',
              fotoFile: null,
              fotoPreview: initialData.foto || '',
              nombre: initialData.nombre || '',
              apellidoPaterno: initialData.apellidoPaterno || '',
              apellidoMaterno: initialData.apellidoMaterno || '',
              edad: initialData.edad?.toString() || '',
              fechaNacimiento: initialData.fechaNacimiento || '',
              ocupacion: initialData.ocupacion || '',
              genero: initialData.genero || '',
              ladoDominante: initialData.ladoDominante || '',
              telefonoContacto: initialData.telefonoContacto || '',
              telefonoEmergencia: initialData.telefonoEmergencia || '',
              nombreContactoEmergencia: initialData.nombreContactoEmergencia || '',
              email: initialData.email || '',
              plataformaFitness: initialData.plataformaFitness || '',
              otraPlataforma: initialData.otraPlataforma || '',
              responsable: initialData.responsable || '',
              responsableId: initialData.responsableId || ''
            });
          } else {
            // Cargar desde Firestore
            const clienteRef = doc(db, 'clientes', clienteId);
            const clienteSnap = await getDoc(clienteRef);

            if (clienteSnap.exists()) {
              const data = clienteSnap.data();
              setFormData({
                foto: data.foto || '',
                fotoFile: null,
                fotoPreview: data.foto || '',
                nombre: data.nombre || '',
                apellidoPaterno: data.apellidoPaterno || '',
                apellidoMaterno: data.apellidoMaterno || '',
                edad: data.edad?.toString() || '',
                fechaNacimiento: data.fechaNacimiento || '',
                ocupacion: data.ocupacion || '',
                genero: data.genero || '',
                ladoDominante: data.ladoDominante || '',
                telefonoContacto: data.telefonoContacto || '',
                telefonoEmergencia: data.telefonoEmergencia || '',
                nombreContactoEmergencia: data.nombreContactoEmergencia || '',
                email: data.email || '',
                plataformaFitness: data.plataformaFitness || '',
                otraPlataforma: data.otraPlataforma || '',
                responsable: data.responsable || '',
                responsableId: data.responsableId || ''
              });
            } else {
              console.error('Cliente no encontrado');
              showErrorToast('No se encontró el cliente');
            }
          }
        } catch (error) {
          console.error('Error al cargar cliente:', error);
          showErrorToast('Error al cargar los datos del cliente');
        } finally {
          setLoadingCliente(false);
        }
      }
    };

    loadClienteData();
  }, [mode, clienteId, initialData]);

  // Cargar profesionales del directorio
  useEffect(() => {
    const fetchProfesionales = async () => {
      try {
        setLoadingProfesionales(true);
        const directorioRef = collection(db, 'directorio');
        const snapshot = await getDocs(directorioRef);
        const profesionalesData = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));
        setProfesionales(profesionalesData);
      } catch (error) {
        console.error('Error al cargar profesionales:', error);
      } finally {
        setLoadingProfesionales(false);
      }
    };

    fetchProfesionales();
  }, []);

  // Handle form input changes
  const handleInputChange = (field, value) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
  };

  // Handle file upload
  const handleFileUpload = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith('image/')) {
      showErrorToast('Por favor selecciona una imagen válida');
      return;
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      showErrorToast('La imagen no debe exceder 5MB');
      return;
    }

    // Create preview
    const reader = new FileReader();
    reader.onload = (e) => {
      setFormData(prev => ({
        ...prev,
        fotoFile: file,
        fotoPreview: e.target.result
      }));
    };
    reader.readAsDataURL(file);
  };

  // Upload image to Firebase Storage
  const uploadImageToStorage = async (file) => {
    try {
      setUploading(true);

      // Create a unique filename
      const fileName = `${Date.now()}_${file.name}`;
      const storageRef = ref(storage, `clientes/${fileName}`);

      // Upload the file
      const snapshot = await uploadBytes(storageRef, file);

      // Get the download URL
      const downloadURL = await getDownloadURL(snapshot.ref);
      return downloadURL;

    } catch (error) {
      console.error('Error uploading image:', error);
      throw error;
    } finally {
      setUploading(false);
    }
  };

  // Calculate age from birth date
  const calculateAge = (birthDate) => {
    if (!birthDate) return '';
    const today = new Date();
    const birth = new Date(birthDate);
    let age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();

    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
      age--;
    }

    return age.toString();
  };

  // Handle birth date change
  const handleBirthDateChange = (date) => {
    // Validar que la fecha no sea futura
    if (date) {
      const selectedDate = new Date(date);
      const today = new Date();
      today.setHours(0, 0, 0, 0); // Resetear horas para comparar solo fechas

      if (selectedDate > today) {
        // Fecha futura detectada - rechazar
        showErrorToast('No se puede seleccionar una fecha de nacimiento futura. Por favor selecciona una fecha válida.');
        handleInputChange('fechaNacimiento', '');
        handleInputChange('edad', '');
        return;
      }
    }

    handleInputChange('fechaNacimiento', date);
    const age = calculateAge(date);
    handleInputChange('edad', age);
  };

  // Save client via server API (Admin SDK, atomic credentials on create)
  const saveClient = async (e) => {
    e.preventDefault();
    const errors = {};
    const cleanEmail = String(formData.email || '').trim().toLowerCase();

    if (!formData.nombre.trim()) errors.nombre = 'El nombre es requerido.';
    if (!formData.apellidoPaterno.trim()) errors.apellidoPaterno = 'El apellido paterno es requerido.';
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      errors.email = 'Ingresa un correo electrónico válido para el acceso del miembro.';
    }

    if (mode === 'create') {
      const pwCheck = validateCustomPassword(password, confirmPassword, cleanEmail);
      if (!pwCheck.valid) {
        if (!pwCheck.requirements.matchesConfirm && confirmPassword.length > 0) {
          errors.confirmPassword = 'La confirmación de contraseña no coincide.';
        }
        const firstPwErr = pwCheck.errors.find((msg) => !msg.includes('confirmación'));
        if (firstPwErr) errors.password = firstPwErr;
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

    try {
      setLoading(true);
      setFieldErrors({});

      // Upload photo if exists
      let photoURL = formData.foto;
      if (formData.fotoFile) {
        photoURL = await uploadImageToStorage(formData.fotoFile);
      }

      const clientData = {
        foto: photoURL || '',
        nombre: formData.nombre.trim(),
        apellidoPaterno: formData.apellidoPaterno.trim(),
        apellidoMaterno: formData.apellidoMaterno.trim(),
        edad: parseInt(formData.edad, 10) || 0,
        fechaNacimiento: formData.fechaNacimiento || '',
        ocupacion: formData.ocupacion.trim(),
        genero: formData.genero || '',
        ladoDominante: formData.ladoDominante || '',
        telefonoContacto: formData.telefonoContacto.trim(),
        telefonoEmergencia: formData.telefonoEmergencia.trim(),
        nombreContactoEmergencia: formData.nombreContactoEmergencia.trim(),
        email: cleanEmail,
        plataformaFitness:
          formData.plataformaFitness === 'Otra'
            ? formData.otraPlataforma
            : formData.plataformaFitness,
        responsable: formData.responsable || '',
        responsableId: formData.responsableId || '',
      };

      if (mode === 'edit' && clienteId) {
        const response = await fetch(`/api/clientes/${clienteId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(clientData),
        });

        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) {
          if (response.status === 409) {
            setFieldErrors((prev) => ({ ...prev, email: result.error }));
          }
          throw new Error(result.error || 'No se pudo actualizar el miembro.');
        }

        invalidateClientesCache();
        if (onSuccess) {
          onSuccess(clienteId, clientData);
        } else {
          router.push('/clientes');
        }
        return;
      }

      // MODO CREATE: Alta administrativa unificada con credenciales independientes del portal
      const response = await fetch('/api/clientes/crear-miembro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...clientData,
          password,
          confirmPassword,
          operationId: operationIdRef.current,
        }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success || !result.id) {
        if (response.status === 409) {
          setFieldErrors((prev) => ({ ...prev, email: result.error }));
        }
        throw new Error(result.error || 'No se pudo registrar el miembro.');
      }

      // Limpiar contraseñas inmediatamente de memoria
      setPassword('');
      setConfirmPassword('');
      invalidateClientesCache();
      showSuccessToast('Miembro y credenciales de acceso creados exitosamente.');

      if (onSuccess) {
        onSuccess(result.id, clientData);
      } else {
        router.push('/clientes');
      }
    } catch (error) {
      console.error('Error saving client:', error?.message);
      showErrorToast(error.message || `Error al ${mode === 'edit' ? 'actualizar' : 'registrar'} el miembro.`);
    } finally {
      setLoading(false);
    }
  };

  // Check if form has data
  const hasFormData = () => {
    return formData.nombre || formData.apellidoPaterno || formData.email ||
      formData.telefonoContacto || formData.fotoPreview;
  };

  // Handle cancel with confirmation
  const handleCancel = async () => {
    if (hasFormData() && mode === 'create') {
      const confirmClose = await confirmDialog({
        title: '¿Cancelar registro?',
        description: 'Se perderán todos los datos ingresados.',
        confirmText: 'Sí, cancelar',
        cancelText: 'Seguir editando',
        variant: 'warning',
      });
      if (!confirmClose) return;
    }

    if (onCancel) {
      onCancel();
    } else {
      router.push('/clientes');
    }
  };

  // Validation
  const isFormValid = () => {
    const baseValid =
      Boolean(formData.nombre.trim()) &&
      Boolean(formData.apellidoPaterno.trim()) &&
      Boolean(formData.fechaNacimiento) &&
      Boolean(formData.telefonoContacto.trim()) &&
      Boolean(formData.genero) &&
      Boolean(formData.ocupacion.trim()) &&
      Boolean(formData.email.trim());

    if (!baseValid) return false;
    if (mode === 'create') {
      return password.length >= 8 && confirmPassword.length >= 8;
    }
    return true;
  };

  // Mostrar loader mientras se cargan datos del cliente
  if (loadingCliente) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <svg className="animate-spin h-12 w-12 text-cyan-600 mx-auto mb-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          <p className="text-gray-600">Cargando datos del cliente...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Top Bar */}
      {showHeader && (
        <header className="bg-white/80 backdrop-blur-sm shadow-lg border-b border-gray-200">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 px-6 py-5">
            <div className="flex items-center gap-4">
              <button
                onClick={handleCancel}
                className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
                title="Volver"
              >
                <ArrowLeft size={24} className="text-gray-600" />
              </button>
              <div>
                <h1 className="text-3xl font-bold bg-gradient-to-r from-gray-800 to-cyan-600 bg-clip-text text-transparent flex items-center gap-3">
                  <Users size={32} className="text-cyan-600" />
                  {mode === 'edit' ? 'Editar Cliente' : 'Nuevo Paciente / Atleta'}
                </h1>
                <p className="text-sm text-gray-500 mt-1">
                  {mode === 'edit'
                    ? 'Actualiza la información del cliente'
                    : 'Completa todos los campos para registrar un nuevo cliente'}
                </p>
              </div>
            </div>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main className={showHeader ? "container mx-auto py-8 px-8" : ""}>
        <form onSubmit={saveClient} className="max-w-5xl mx-auto">
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden">

            {/* Form Content */}
            <div className="px-8 py-8">

              {/* Photo Upload Section */}
              <div className="mb-8 pb-8 border-b border-gray-200">
                <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
                  <Camera size={24} className="mr-2 text-cyan-600" />
                  Fotografía del Cliente
                </h3>
                <div className="flex flex-col items-center">
                  {formData.fotoPreview ? (
                    <div className="relative">
                      <img
                        src={formData.fotoPreview}
                        alt="Preview"
                        className="w-32 h-32 rounded-full object-cover border-4 border-cyan-100 shadow-lg"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setFormData(prev => ({ ...prev, fotoPreview: '', fotoFile: null }));
                        }}
                        className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-2 hover:bg-red-600 shadow-lg transition-colors"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ) : (
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      className="w-32 h-32 rounded-full border-4 border-dashed border-gray-300 flex items-center justify-center cursor-pointer hover:border-cyan-500 hover:bg-cyan-50 transition-all"
                    >
                      <Camera size={32} className="text-gray-400" />
                    </div>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 px-4 py-2 text-sm text-cyan-600 hover:text-cyan-700 font-medium hover:bg-cyan-50 rounded-lg transition-colors"
                  >
                    {formData.fotoPreview ? 'Cambiar foto' : 'Subir foto'}
                  </button>
                  {uploading && (
                    <p className="text-sm text-cyan-600 mt-2 font-medium">Subiendo imagen...</p>
                  )}
                </div>
              </div>

              {/* Personal Information Section */}
              <div className="mb-8 pb-8 border-b border-gray-200">
                <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
                  <User size={24} className="mr-2 text-cyan-600" />
                  Información Personal
                </h3>

                {/* Name Fields */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Nombre <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.nombre}
                      onChange={(e) => handleInputChange('nombre', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      placeholder="Nombre"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Apellido Paterno <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.apellidoPaterno}
                      onChange={(e) => handleInputChange('apellidoPaterno', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      placeholder="Apellido paterno"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Apellido Materno
                    </label>
                    <input
                      type="text"
                      value={formData.apellidoMaterno}
                      onChange={(e) => handleInputChange('apellidoMaterno', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      placeholder="Apellido materno"
                    />
                  </div>
                </div>

                {/* Age and Birth Date */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      <Calendar size={16} className="inline mr-1" />
                      Fecha de Nacimiento <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={formData.fechaNacimiento}
                      onChange={(e) => handleBirthDateChange(e.target.value)}
                      max={new Date().toISOString().split('T')[0]}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Edad
                    </label>
                    <input
                      type="number"
                      value={formData.edad}
                      readOnly
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-50 outline-none"
                      placeholder="Se calcula automáticamente"
                    />
                  </div>
                </div>

                {/* Gender and Dominant Side */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Género <span className="text-red-500">*</span>
                    </label>
                    <select
                      required
                      value={formData.genero}
                      onChange={(e) => handleInputChange('genero', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                    >
                      <option value="">Seleccionar género</option>
                      <option value="Masculino">Masculino</option>
                      <option value="Femenino">Femenino</option>
                      <option value="Otro">Otro</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Lado Dominante
                    </label>
                    <select
                      value={formData.ladoDominante}
                      onChange={(e) => handleInputChange('ladoDominante', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                    >
                      <option value="">Seleccionar lado dominante</option>
                      <option value="Derecho">Derecho</option>
                      <option value="Izquierdo">Izquierdo</option>
                      <option value="Ambidiestro">Ambidiestro</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Fitness Platform Section */}
              <div className="mb-8 pb-8 border-b border-gray-200">
                <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
                  <Activity size={24} className="mr-2 text-cyan-600" />
                  Plataforma Fitness
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      ¿Viene de una plataforma fitness?
                    </label>
                    <select
                      value={formData.plataformaFitness}
                      onChange={(e) => {
                        handleInputChange('plataformaFitness', e.target.value);
                        if (e.target.value !== 'Otra') {
                          handleInputChange('otraPlataforma', '');
                        }
                      }}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                    >
                      <option value="">No / Sin plataforma</option>
                      <option value="Fitpass">Fitpass</option>
                      <option value="Wellhub">Wellhub</option>
                      <option value="Totalpass">Totalpass</option>
                      <option value="Otra">Otra</option>
                    </select>
                  </div>

                  {formData.plataformaFitness === 'Otra' && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Especifica la plataforma
                      </label>
                      <input
                        type="text"
                        value={formData.otraPlataforma}
                        onChange={(e) => handleInputChange('otraPlataforma', e.target.value)}
                        className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                        placeholder="Nombre de la plataforma"
                      />
                    </div>
                  )}
                </div>

                {formData.plataformaFitness && formData.plataformaFitness !== '' && (
                  <div className="mt-4 p-4 bg-cyan-50 border border-cyan-200 rounded-lg">
                    <p className="text-sm text-cyan-800">
                      ℹ️ <strong>Cliente de plataforma fitness:</strong> {formData.plataformaFitness === 'Otra' ? formData.otraPlataforma : formData.plataformaFitness}
                    </p>
                  </div>
                )}
              </div>

              {/* Responsable/Personal a Cargo Section */}
              <div className="mb-8 pb-8 border-b border-gray-200">
                <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
                  <User size={24} className="mr-2 text-cyan-600" />
                  Personal Responsable
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Personal a cargo del cliente
                    </label>
                    {loadingProfesionales ? (
                      <div className="w-full px-4 py-3 border border-gray-300 rounded-xl bg-gray-50 flex items-center justify-center">
                        <span className="text-sm text-gray-500">Cargando personal...</span>
                      </div>
                    ) : (
                      <select
                        value={formData.responsableId}
                        onChange={(e) => {
                          const selectedId = e.target.value;
                          const selectedProfessional = profesionales.find(p => p.id === selectedId);
                          handleInputChange('responsableId', selectedId);
                          handleInputChange('responsable', selectedProfessional ? `${selectedProfessional.nombre} ${selectedProfessional.apellidoPaterno}` : '');
                        }}
                        className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      >
                        <option value="">Sin asignar</option>
                        {profesionales.map((prof) => (
                          <option key={prof.id} value={prof.id}>
                            {prof.nombre} {prof.apellidoPaterno} {prof.apellidoMaterno || ''} - {prof.especialidad || 'Sin especialidad'}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {formData.responsable && (
                    <div className="flex items-center p-4 bg-cyan-50 border border-cyan-200 rounded-xl">
                      <User size={20} className="text-cyan-600 mr-3" />
                      <div>
                        <p className="text-sm font-medium text-gray-900">Personal asignado</p>
                        <p className="text-sm text-cyan-700 font-semibold">{formData.responsable}</p>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Contact Information Section */}
              <div className="mb-8 pb-8 border-b border-gray-200">
                <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
                  <Phone size={24} className="mr-2 text-cyan-600" />
                  Información de Contacto
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Teléfono de Contacto <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="tel"
                      required
                      value={formData.telefonoContacto}
                      onChange={(e) => handleInputChange('telefonoContacto', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      placeholder="55 1234 5678"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Teléfono de Emergencia
                    </label>
                    <input
                      type="tel"
                      value={formData.telefonoEmergencia}
                      onChange={(e) => handleInputChange('telefonoEmergencia', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      placeholder="55 1234 5678"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      <Mail size={16} className="inline mr-1" />
                      Correo electrónico de acceso <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={formData.email}
                      onChange={(e) => {
                        handleInputChange('email', e.target.value);
                        if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: '' }));
                      }}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      placeholder="miembro@ejemplo.com"
                    />
                    {fieldErrors.email && (
                      <p className="mt-1 text-xs text-red-600 font-medium">{fieldErrors.email}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Nombre del Contacto de Emergencia
                    </label>
                    <input
                      type="text"
                      value={formData.nombreContactoEmergencia}
                      onChange={(e) => handleInputChange('nombreContactoEmergencia', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      placeholder="Nombre completo del contacto"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Ocupación <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.ocupacion}
                      onChange={(e) => handleInputChange('ocupacion', e.target.value)}
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 outline-none transition-all"
                      placeholder="Ej: Estudiante, Profesional"
                    />
                  </div>
                </div>
              </div>

              {/* Credenciales de acceso al portal (obligatorias en alta) */}
              {mode === 'create' && (
                <div className="mb-8 pb-8 border-b border-gray-200 space-y-5">
                  <div>
                    <h3 className="text-xl font-semibold text-gray-900 flex items-center">
                      <KeyRound size={22} className="mr-2 text-[#1c4040]" />
                      Credenciales de acceso
                    </h3>
                    <p className="text-xs text-gray-500 mt-1">
                      Define la contraseña inicial del miembro para iniciar sesión directamente en el portal con su correo electrónico, sin códigos OTP ni pasos adicionales.
                    </p>
                  </div>

                  <PasswordInputField
                    password={password}
                    confirmPassword={confirmPassword}
                    onPasswordChange={(val) => {
                      setPassword(val);
                      if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: '' }));
                    }}
                    onConfirmPasswordChange={(val) => {
                      setConfirmPassword(val);
                      if (fieldErrors.confirmPassword) {
                        setFieldErrors((p) => ({ ...p, confirmPassword: '' }));
                      }
                    }}
                    email={formData.email}
                    disabled={loading}
                    passwordError={fieldErrors.password}
                    confirmError={fieldErrors.confirmPassword}
                  />
                </div>
              )}

              {/* Summary Section */}
              <div className="bg-linear-to-br from-cyan-50 to-blue-50 rounded-xl p-6 border border-cyan-100">
                <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center">
                  <FileText size={20} className="mr-2 text-cyan-600" />
                  Resumen del Cliente
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                  <div className="space-y-2">
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Nombre Completo:</span>
                      <span className="text-gray-900">
                        {`${formData.nombre} ${formData.apellidoPaterno} ${formData.apellidoMaterno}`.trim() || 'No especificado'}
                      </span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Edad:</span>
                      <span className="text-gray-900">{formData.edad ? `${formData.edad} años` : 'No especificado'}</span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Fecha de Nacimiento:</span>
                      <span className="text-gray-900">{formData.fechaNacimiento || 'No especificado'}</span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Género:</span>
                      <span className="text-gray-900">{formData.genero || 'No especificado'}</span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Lado Dominante:</span>
                      <span className="text-gray-900">{formData.ladoDominante || 'No especificado'}</span>
                    </p>
                  </div>
                  <div className="space-y-2">
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Ocupación:</span>
                      <span className="text-gray-900">{formData.ocupacion || 'No especificado'}</span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Plataforma Fitness:</span>
                      <span className="text-gray-900">
                        {formData.plataformaFitness === 'Otra' ? formData.otraPlataforma : (formData.plataformaFitness || 'No especificado')}
                      </span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Tel. Contacto:</span>
                      <span className="text-gray-900">{formData.telefonoContacto || 'No especificado'}</span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Tel. Emergencia:</span>
                      <span className="text-gray-900">{formData.telefonoEmergencia || 'No especificado'}</span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Contacto Emergencia:</span>
                      <span className="text-gray-900">{formData.nombreContactoEmergencia || 'No especificado'}</span>
                    </p>
                    <p className="flex items-start">
                      <span className="font-medium text-gray-700 min-w-[140px]">Email:</span>
                      <span className="text-gray-900">{formData.email || 'No especificado'}</span>
                    </p>
                  </div>
                </div>
              </div>

            </div>

            {/* Footer with Action Buttons */}
            <div className="bg-gray-50 px-8 py-6 border-t border-gray-200">
              <div className="flex justify-between items-center">
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={loading}
                  className="px-6 py-3 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-xl hover:bg-gray-50 disabled:opacity-50 transition-colors shadow-sm"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  disabled={!isFormValid() || loading || uploading}
                  className="flex items-center px-8 py-3 text-sm font-medium text-white bg-gradient-to-r from-cyan-600 to-cyan-700 rounded-xl hover:from-cyan-700 hover:to-cyan-800 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg"
                >
                  {loading ? (
                    <>
                      <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                      {mode === 'edit' ? 'Actualizando...' : 'Guardando...'}
                    </>
                  ) : (
                    <>
                      <Save size={18} className="mr-2" />
                      {mode === 'edit' ? 'Actualizar Paciente / Atleta' : 'Registrar Cliente'}
                    </>
                  )}
                </button>
              </div>
            </div>

          </div>
        </form>
      </main>
    </>
  );
}
