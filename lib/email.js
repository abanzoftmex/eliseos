import { Resend } from 'resend';

const DEFAULT_EMAIL_FROM =
  'Elíseos Box & Fitness <noreply@email.jhernandez.mx>';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildClientFullName(clienteData = {}) {
  const apellidoPaterno = String(clienteData.apellidoPaterno || '').trim();
  const apellidoMaterno = String(clienteData.apellidoMaterno || '').trim();
  const apellidoLegacy = String(clienteData.apellido || '').trim();

  const apellidos = [apellidoPaterno, apellidoMaterno].filter(Boolean).join(' ') || apellidoLegacy;
  const fullName = [String(clienteData.nombre || '').trim(), apellidos]
    .filter(Boolean)
    .join(' ')
    .trim();

  return fullName || 'Cliente';
}

function getResendClient(env = process.env) {
  const apiKey = typeof env?.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  if (!apiKey) return null;
  return new Resend(apiKey);
}

/**
 * Envía un correo de alerta de expiración de plan a un miembro de Elíseos.
 *
 * @param {object} clienteData - { nombre, apellidoPaterno?, apellidoMaterno?, apellido?, email }
 * @param {object} planData    - { nombre, fechaExpiracion (Date|string), diasRestantes }
 * @param {object} [options]   - { resendClient?, env? }
 * @returns {Promise<{ success: boolean, id?: string, error?: string }>}
 */
export async function sendPlanExpirationEmail(clienteData, planData, options = {}) {
  const env = options.env || process.env;

  if (!clienteData?.email) {
    return { success: false, error: 'Email del cliente no disponible' };
  }

  const resendClient = options.resendClient || getResendClient(env);
  if (!resendClient) {
    return { success: false, error: 'RESEND_API_KEY no configurada' };
  }

  const fromEmail =
    (typeof env?.EMAIL_FROM === 'string' && env.EMAIL_FROM.trim()) ||
    DEFAULT_EMAIL_FROM;

  const clienteNombre = escapeHtml(buildClientFullName(clienteData));
  const planNombre = escapeHtml(planData?.nombre || 'Tu plan');
  const diasRestantes = Number.isFinite(Number(planData?.diasRestantes))
    ? Number(planData.diasRestantes)
    : 0;

  const fechaExpRaw = planData?.fechaExpiracion
    ? new Date(planData.fechaExpiracion).toLocaleDateString('es-MX', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'America/Mexico_City',
      })
    : 'próximamente';
  const fechaExp = escapeHtml(fechaExpRaw);

  const isExpired = diasRestantes <= 0;
  const subject = isExpired
    ? 'Tu plan ha vencido — Elíseos Box & Fitness'
    : `Tu plan vence en ${diasRestantes} día${diasRestantes !== 1 ? 's' : ''} — Elíseos Box & Fitness`;

  const baseUrl =
    typeof env?.NEXT_PUBLIC_BASE_URL === 'string' && env.NEXT_PUBLIC_BASE_URL.trim()
      ? env.NEXT_PUBLIC_BASE_URL.trim().replace(/\/$/, '')
      : '';
  const portalUrl = baseUrl ? `${baseUrl}/portal/productos` : '';

  const ctaSection = portalUrl
    ? `<table cellpadding="0" cellspacing="0" style="margin:0 0 32px;">
        <tr>
          <td style="background:#1c4040;border-radius:12px;padding:14px 32px;text-align:center;">
            <a href="${escapeHtml(portalUrl)}" style="color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;letter-spacing:0.5px;text-transform:uppercase;">
              Ver mi plan en Elíseos →
            </a>
          </td>
        </tr>
      </table>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:40px 16px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);max-width:600px;width:100%;">
          <tr>
            <td style="background:#1c4040;padding:36px 40px;text-align:center;">
              <h1 style="color:#ffffff;font-size:26px;font-weight:900;letter-spacing:-0.5px;margin:0;">
                Elíseos Box &amp; Fitness
              </h1>
              <p style="color:rgba(255,255,255,0.8);font-size:13px;margin:8px 0 0;">
                Notificación de membresía
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:40px;">
              <p style="font-size:16px;color:#64748b;margin:0 0 8px;">Hola, <strong style="color:#0f172a;">${clienteNombre}</strong></p>
              ${
                isExpired
                  ? `<h2 style="font-size:22px;font-weight:800;color:#dc2626;margin:16px 0;">Tu plan ha vencido</h2>
                     <p style="font-size:15px;color:#475569;line-height:1.7;margin:0 0 24px;">
                       Tu plan <strong>${planNombre}</strong> venció el <strong>${fechaExp}</strong>.
                       Para continuar disfrutando de tus sesiones, renueva en recepción o desde tu portal.
                     </p>`
                  : `<h2 style="font-size:22px;font-weight:800;color:#d97706;margin:16px 0;">Tu plan está por vencer</h2>
                     <p style="font-size:15px;color:#475569;line-height:1.7;margin:0 0 24px;">
                       Tu plan <strong>${planNombre}</strong> vence el <strong>${fechaExp}</strong>
                       — en <strong>${diasRestantes} día${diasRestantes !== 1 ? 's' : ''}</strong>.
                       Te recomendamos renovar antes de esa fecha para no perder tu continuidad.
                     </p>`
              }
              ${ctaSection}
              <p style="font-size:13px;color:#94a3b8;line-height:1.7;margin:0;">
                Si ya realizaste tu renovación, ignora este mensaje.<br/>
                Ante cualquier duda contáctanos directamente en nuestras instalaciones.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;padding:24px 40px;text-align:center;border-top:1px solid #e2e8f0;">
              <p style="font-size:12px;color:#94a3b8;margin:0;">
                © ${new Date().getFullYear()} Elíseos Box &amp; Fitness · Todos los derechos reservados
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  try {
    const response = await resendClient.emails.send({
      from: fromEmail,
      to: [clienteData.email],
      subject,
      html,
    });

    if (response?.error) {
      return {
        success: false,
        error: response.error.message || 'Error reportado por Resend',
      };
    }

    const emailId = response?.data?.id || response?.id || null;
    if (!emailId) {
      return {
        success: false,
        error: 'Respuesta inválida del proveedor de correo (sin ID)',
      };
    }

    return { success: true, id: emailId };
  } catch (err) {
    return { success: false, error: err?.message || 'Error al enviar correo' };
  }
}
