#!/usr/bin/env node

/**
 * Script cron para ejecutar la verificación de expiración de paquetes en Elíseos.
 *
 * Variables de entorno requeridas:
 * - CRON_SECRET (obligatoria, longitud mínima 32 caracteres)
 * - BASE_URL (opcional, default: http://localhost:3000)
 *
 * Uso:
 * CRON_SECRET="<secreto>" BASE_URL="https://tu-dominio" node scripts/verificar-expiracion-paquetes.js
 *
 * Ejemplo crontab (todos los días a las 2:00 AM):
 * 0 2 * * * cd /ruta/a/tu/proyecto && node scripts/verificar-expiracion-paquetes.js >> logs/cron-expiracion.log 2>&1
 */

const https = require('https');
const http = require('http');

const MIN_CRON_SECRET_LENGTH = 32;
const API_ENDPOINT = '/api/paquetes/verificar-expiracion';

/**
 * Valida la configuración de entorno y construye los parámetros de petición
 * sin exponer ni imprimir nunca el valor de CRON_SECRET.
 */
function buildCronRequestConfig(env = process.env) {
  const rawSecret = env?.CRON_SECRET;
  const cronSecret = typeof rawSecret === 'string' ? rawSecret.trim() : '';

  if (!cronSecret || cronSecret.length < MIN_CRON_SECRET_LENGTH) {
    throw new Error(
      `CRON_SECRET es obligatorio y debe tener al menos ${MIN_CRON_SECRET_LENGTH} caracteres.`
    );
  }

  const baseUrl =
    typeof env?.BASE_URL === 'string' && env.BASE_URL.trim()
      ? env.BASE_URL.trim()
      : 'http://localhost:3000';

  const url = new URL(API_ENDPOINT, baseUrl);

  return {
    url,
    options: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cronSecret}`,
      },
    },
  };
}

function makeRequest(env = process.env) {
  const { url, options } = buildCronRequestConfig(env);
  const protocol = url.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    console.log(
      `[${new Date().toISOString()}] Iniciando verificación de expiración de paquetes...`
    );
    console.log(`[${new Date().toISOString()}] Endpoint: ${url.origin}${url.pathname}`);

    const req = protocol.request(url, options, (res) => {
      let data = '';

      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        const statusCode = res.statusCode || 0;
        let result = null;
        try {
          result = data ? JSON.parse(data) : {};
        } catch (parseErr) {
          console.error(
            `[${new Date().toISOString()}] Error al parsear respuesta (HTTP ${statusCode}):`,
            parseErr.message
          );
          reject(new Error(`Respuesta no JSON (HTTP ${statusCode})`));
          return;
        }

        if (statusCode < 200 || statusCode >= 300 || !result.success) {
          const errMsg = result?.error || `HTTP ${statusCode}`;
          console.error(
            `[${new Date().toISOString()}] Error en la verificación (HTTP ${statusCode}): ${errMsg}`
          );
          reject(new Error(`Verificación fallida (HTTP ${statusCode}): ${errMsg}`));
          return;
        }

        console.log(
          `[${new Date().toISOString()}] Verificación completada exitosamente`
        );
        console.log(
          `[${new Date().toISOString()}] Paquetes verificados: ${result.paquetesVerificados}`
        );
        console.log(
          `[${new Date().toISOString()}] Paquetes actualizados a expirado: ${result.paquetesActualizados}`
        );
        if (typeof result.emailsEnviados === 'number') {
          console.log(
            `[${new Date().toISOString()}] Correos enviados: ${result.emailsEnviados}`
          );
        }

        if (Array.isArray(result.errores) && result.errores.length > 0) {
          console.warn(
            `[${new Date().toISOString()}] Se reportaron ${result.errores.length} error(es) individuales.`
          );
        }

        resolve(result);
      });
    });

    req.on('error', (error) => {
      console.error(
        `[${new Date().toISOString()}] Error en la petición:`,
        error.message
      );
      reject(error);
    });

    req.end();
  });
}

if (require.main === module) {
  try {
    // Validar CRON_SECRET antes de abrir conexión
    buildCronRequestConfig(process.env);
  } catch (configError) {
    console.error(`[${new Date().toISOString()}] Abortado: ${configError.message}`);
    process.exit(1);
  }

  makeRequest(process.env)
    .then(() => {
      console.log(`[${new Date().toISOString()}] Script finalizado correctamente`);
      process.exit(0);
    })
    .catch(() => {
      console.error(`[${new Date().toISOString()}] Script finalizado con errores`);
      process.exit(1);
    });
}

module.exports = {
  MIN_CRON_SECRET_LENGTH,
  API_ENDPOINT,
  buildCronRequestConfig,
  makeRequest,
};
