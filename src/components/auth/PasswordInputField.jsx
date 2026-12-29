import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Check, X } from 'lucide-react';
import { getPasswordRequirements, PASSWORD_MIN_LENGTH } from '../../../lib/permissions/passwordValidation';

/**
 * Campo reutilizable de contraseña personalizada + confirmación con validación en vivo.
 * NO incluye generador oculto ni opción de cambio obligatorio en primer inicio.
 */
export default function PasswordInputField({
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmPasswordChange,
  email = '',
  disabled = false,
  passwordError = '',
  confirmError = '',
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const reqs = getPasswordRequirements(password, confirmPassword, email);

  const requirementItems = [
    { key: 'hasMinLength', label: `Mínimo ${PASSWORD_MIN_LENGTH} caracteres`, ok: reqs.hasMinLength },
    { key: 'hasUppercase', label: 'Al menos una mayúscula (A-Z)', ok: reqs.hasUppercase },
    { key: 'hasLowercase', label: 'Al menos una minúscula (a-z)', ok: reqs.hasLowercase },
    { key: 'hasNumber', label: 'Al menos un número (0-9)', ok: reqs.hasNumber },
    { key: 'notEqualEmail', label: 'Distinta del correo electrónico', ok: Boolean(password) && reqs.notEqualEmail },
    { key: 'matchesConfirm', label: 'Confirmación coincidente', ok: reqs.matchesConfirm },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-2">
            Contraseña personalizada *
          </label>
          <div className="relative">
            <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              disabled={disabled}
              autoComplete="new-password"
              placeholder={`Mínimo ${PASSWORD_MIN_LENGTH} caracteres`}
              className={`w-full pl-10 pr-11 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040] transition-colors ${
                passwordError ? 'border-red-400 bg-red-50/40' : 'border-gray-300 bg-white'
              }`}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              disabled={disabled}
              aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-gray-800"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {passwordError && (
            <p className="mt-1 text-xs text-red-600 font-medium">{passwordError}</p>
          )}
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-2">
            Confirmar contraseña *
          </label>
          <div className="relative">
            <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type={showConfirm ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => onConfirmPasswordChange(e.target.value)}
              disabled={disabled}
              autoComplete="new-password"
              placeholder="Repite la contraseña"
              className={`w-full pl-10 pr-11 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1c4040] transition-colors ${
                confirmError ? 'border-red-400 bg-red-50/40' : 'border-gray-300 bg-white'
              }`}
              required
            />
            <button
              type="button"
              onClick={() => setShowConfirm((prev) => !prev)}
              disabled={disabled}
              aria-label={showConfirm ? 'Ocultar confirmación' : 'Mostrar confirmación'}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-gray-800"
            >
              {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {confirmError && (
            <p className="mt-1 text-xs text-red-600 font-medium">{confirmError}</p>
          )}
        </div>
      </div>

      {/* Indicador de requisitos */}
      <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2.5">
          Requisitos de contraseña
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {requirementItems.map((item) => (
            <div
              key={item.key}
              className={`flex items-center gap-2 text-xs font-medium ${
                item.ok ? 'text-emerald-700' : 'text-gray-500'
              }`}
            >
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                  item.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-200 text-gray-500'
                }`}
              >
                {item.ok ? <Check className="w-3 h-3" /> : <X className="w-2.5 h-2.5" />}
              </span>
              <span>{item.label}</span>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-gray-500 mt-3">
          La contraseña se establece directamente en Firebase Authentication y no se almacena en texto plano ni en Firestore.
        </p>
      </div>
    </div>
  );
}
