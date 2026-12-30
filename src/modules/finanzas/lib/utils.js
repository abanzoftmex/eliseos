// Utility functions for the application

/**
 * Format currency amount
 * @param {number} amount 
 * @returns {string}
 */
export const formatCurrency = (amount) => {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN'
  }).format(amount);
};

/**
 * Format date
 * @param {Date|string} date 
 * @returns {string}
 */
export const formatDate = (date) => {
  const dateObj = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  }).format(dateObj);
};

/**
 * Format date for input fields
 * @param {Date|string} date 
 * @returns {string}
 */
export const formatDateForInput = (date) => {
  const dateObj = date instanceof Date ? date : new Date(date);
  return dateObj.toISOString().split('T')[0];
};

/**
 * Validate file type and size
 * @param {File} file 
 * @param {Array} acceptedTypes 
 * @param {number} maxSize 
 * @returns {Object}
 */
export const validateFile = (file, acceptedTypes, maxSize) => {
  const errors = [];
  
  if (!acceptedTypes.includes(file.type)) {
    errors.push('Tipo de archivo no permitido');
  }
  
  if (file.size > maxSize) {
    errors.push('El archivo es demasiado grande');
  }
  
  return {
    isValid: errors.length === 0,
    errors
  };
};

/**
 * Generate unique ID
 * @returns {string}
 */
export const generateId = () => {
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
};

/**
 * Debounce function
 * @param {Function} func 
 * @param {number} wait 
 * @returns {Function}
 */
export const debounce = (func, wait) => {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
};

/**
 * Sleep/delay function
 * @param {number} ms - milliseconds to wait
 * @returns {Promise}
 */
export const sleep = (ms) => {
  return new Promise(resolve => setTimeout(resolve, ms));
};

/**
 * Envía una notificación financiera tipada al servidor (`/api/email/send`)
 * respetando rate limiting y validando la respuesta HTTP.
 * @param {Object} payload - { template, transactionId, paymentId?, recipientEmail?, includeReceiptLinks?, deliveryMode?, idempotencyKey? }
 * @returns {Promise<Object>}
 */
export const sendFinancialNotification = async (payload) => {
  if (sendFinancialNotification.lastSent) {
    const timeSinceLastSent = Date.now() - sendFinancialNotification.lastSent;
    if (timeSinceLastSent < 500) {
      await sleep(500 - timeSinceLastSent);
    }
  }

  try {
    const response = await fetch("/api/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    sendFinancialNotification.lastSent = Date.now();
    const data = await response.json().catch(() => ({}));

    if (!response.ok || data?.success === false) {
      throw new Error(data?.error || `Error al enviar notificación (HTTP ${response.status})`);
    }

    return data;
  } catch (error) {
    sendFinancialNotification.lastSent = Date.now();
    throw error;
  }
};

sendFinancialNotification.lastSent = null;