/**
 * Endpoint único de alta administrativa de miembros: POST /api/clientes/crear-miembro
 *
 * Arquitectura independiente:
 * - Valida sesión administrativa (`eliseos_session`) y permiso `clientes.create`.
 * - NO crea cuentas en Firebase Authentication ni documentos en `users`.
 * - Crea atómicamente en un `adminDb.batch()`:
 *     1. `clientes/{clienteId}`
 *     2. `portalUserCredentials/{clienteId}` (salt individual + hash `scrypt`)
 *     3. `memberAccessAuditLogs/{auditId}` (sin contraseña ni hash)
 * - Idempotente mediante `operationId`.
 */

import crypto from 'node:crypto';
import { adminDb } from '../../../core/firebase/admin.js';
import { requirePermission } from '../../../../lib/server/requirePermission.js';
import { validateCustomPassword } from '../../../../lib/permissions/passwordValidation.js';
import {
  PORTAL_COLLECTIONS,
  normalizeEmail,
  findAllPortalUsersByEmail,
  buildPortalCredentialsDoc,
} from '../../../../lib/portalAuth.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createCrearMiembroHandler(deps = {}) {
  const getAdminDb = () => deps.adminDb || adminDb;
  const checkPermission = deps.requirePermission || requirePermission;

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, error: 'Método no permitido' });
    }

    const actor = await checkPermission(req, res, 'clientes.create');
    if (!actor) return;

    const dbSvc = getAdminDb();
    if (!dbSvc) {
      return res.status(500).json({
        success: false,
        error: 'Servicio de base de datos no disponible en el servidor.',
      });
    }

    const body = req.body || {};
    const {
      nombre,
      apellidoPaterno,
      apellidoMaterno = '',
      edad = 0,
      fechaNacimiento = '',
      ocupacion = '',
      genero = '',
      ladoDominante = '',
      telefonoContacto = '',
      telefonoEmergencia = '',
      nombreContactoEmergencia = '',
      email,
      password,
      confirmPassword = null,
      plataformaFitness = '',
      responsable = '',
      responsableId = '',
      foto = '',
      operationId: incomingOpId,
    } = body;

    const cleanNombre = String(nombre || '').trim();
    const cleanApellidoP = String(apellidoPaterno || '').trim();
    const cleanApellidoM = String(apellidoMaterno || '').trim();
    const cleanEmail = normalizeEmail(email);

    if (!cleanNombre || !cleanApellidoP) {
      return res.status(400).json({
        success: false,
        error: 'Nombre y apellido paterno son requeridos.',
      });
    }

    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Ingresa un correo electrónico válido para el acceso del miembro.',
      });
    }

    const passwordCheck = validateCustomPassword(password, confirmPassword, cleanEmail);
    if (!passwordCheck.valid) {
      return res.status(400).json({
        success: false,
        error: passwordCheck.errors[0],
        details: passwordCheck.errors,
      });
    }

    const operationId =
      typeof incomingOpId === 'string' && incomingOpId.trim().length >= 8
        ? incomingOpId.trim().slice(0, 128)
        : crypto.randomUUID();

    try {
      // 1. Idempotencia: evitar duplicados en doble clic o reintentos de red
      const existingOpSnap = await dbSvc
        .collection(PORTAL_COLLECTIONS.CLIENTES)
        .where('creationOperationId', '==', operationId)
        .limit(1)
        .get();

      if (!existingOpSnap.empty) {
        const existingDoc = existingOpSnap.docs[0];
        const existingData = existingDoc.data() || {};
        return res.status(200).json({
          success: true,
          idempotent: true,
          id: existingDoc.id,
          cliente: {
            id: existingDoc.id,
            nombre: existingData.nombre,
            apellidoPaterno: existingData.apellidoPaterno,
            apellidoMaterno: existingData.apellidoMaterno || '',
            email: existingData.email,
            status: existingData.status || 'active',
            portalAccessEnabled: existingData.portalAccessEnabled !== false,
          },
        });
      }

      // 2. Unicidad del correo exclusivamente en dominio de miembros (`clientes` y `atletas`)
      const existingEmailMatches = await findAllPortalUsersByEmail(cleanEmail, dbSvc);
      if (existingEmailMatches.length > 0) {
        return res.status(409).json({
          success: false,
          error: 'Ya existe un miembro registrado con este correo electrónico.',
        });
      }

      // 3. Generar hash scrypt antes del WriteBatch (nunca persistir contraseña original)
      const nowIso = new Date().toISOString();
      const clienteRef = dbSvc.collection(PORTAL_COLLECTIONS.CLIENTES).doc();
      const credRef = dbSvc.collection(PORTAL_COLLECTIONS.CREDENTIALS).doc(clienteRef.id);
      const auditRef = dbSvc.collection(PORTAL_COLLECTIONS.AUDIT).doc();

      const credentialsDoc = buildPortalCredentialsDoc({
        userId: clienteRef.id,
        email: cleanEmail,
        password,
        actor,
        isReset: false,
      });

      const clienteDoc = {
        foto: String(foto || '').trim(),
        nombre: cleanNombre,
        apellidoPaterno: cleanApellidoP,
        apellidoMaterno: cleanApellidoM,
        edad: Number.isFinite(Number(edad)) ? parseInt(edad, 10) || 0 : 0,
        fechaNacimiento: String(fechaNacimiento || '').trim(),
        ocupacion: String(ocupacion || '').trim(),
        genero: String(genero || '').trim(),
        ladoDominante: String(ladoDominante || '').trim(),
        telefonoContacto: String(telefonoContacto || '').trim(),
        telefonoEmergencia: String(telefonoEmergencia || '').trim(),
        nombreContactoEmergencia: String(nombreContactoEmergencia || '').trim(),
        email: cleanEmail,
        emailLower: cleanEmail,
        plataformaFitness: String(plataformaFitness || '').trim(),
        responsable: String(responsable || '').trim(),
        responsableId: String(responsableId || '').trim(),
        tipo: 'cliente',
        status: 'active',
        activo: true,
        portalAccessEnabled: true,
        creationOperationId: operationId,
        createdAt: nowIso,
        createdBy: actor.uid,
        updatedAt: nowIso,
      };

      const auditDoc = {
        action: 'member_access_created',
        clienteId: clienteRef.id,
        actorUid: actor.uid,
        actorEmail: actor.email || '',
        actorName: actor.nombre || actor.email || '',
        details: {
          email: cleanEmail,
          operationId,
        },
        timestamp: nowIso,
      };

      // 4. Persistencia atómica: ficha + credenciales + auditoría en el mismo batch
      const batch = dbSvc.batch();
      batch.set(clienteRef, clienteDoc);
      batch.set(credRef, credentialsDoc);
      batch.set(auditRef, auditDoc);
      await batch.commit();

      return res.status(201).json({
        success: true,
        message: 'Miembro y acceso al portal creados exitosamente.',
        id: clienteRef.id,
        operationId,
        cliente: {
          id: clienteRef.id,
          nombre: clienteDoc.nombre,
          apellidoPaterno: clienteDoc.apellidoPaterno,
          apellidoMaterno: clienteDoc.apellidoMaterno,
          email: clienteDoc.email,
          status: clienteDoc.status,
          portalAccessEnabled: true,
          createdAt: nowIso,
        },
      });
    } catch (error) {
      console.error('[api/clientes/crear-miembro] Error:', error?.code || error?.message);
      return res.status(500).json({
        success: false,
        error: 'Error interno al registrar el miembro.',
        operationId,
      });
    }
  };
}

export default createCrearMiembroHandler();
