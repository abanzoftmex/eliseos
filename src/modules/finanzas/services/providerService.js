import { 
  collection, 
  doc, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  getDoc, 
  getDocs, 
  query, 
  where, 
  orderBy,
  limit,
  startAfter,
  documentId,
  serverTimestamp 
} from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';

const COLLECTION_NAME = 'providers';
export const PROVIDER_TX_PAGE_SIZE = 100;
const inFlightDeletes = new Set();

/**
 * Verifica de forma paginada y fail-closed si un proveedor tiene transacciones asociadas activas.
 * Considera asociadas todas las transacciones con `isDeleted !== true` (incluye `false` y campo ausente).
 * Ante cualquier error de Firestore relanza el error (nunca devuelve `false`).
 */
export async function checkProviderHasAssociatedTransactions(providerId, deps = {}) {
  const cleanId = typeof providerId === 'string' ? providerId.trim() : '';
  if (!cleanId) {
    throw new Error('ID de proveedor inválido');
  }

  const pageSize =
    Number.isInteger(deps.pageSize) && deps.pageSize > 0
      ? deps.pageSize
      : PROVIDER_TX_PAGE_SIZE;

  const fetchPage =
    deps.fetchPage ||
    (async (cursor) => {
      const dbSvc = deps.db || db;
      const transactionsRef = collection(dbSvc, 'transactions');
      const constraints = [
        where('providerId', '==', cleanId),
        orderBy(documentId()),
        limit(pageSize),
      ];
      if (cursor) {
        constraints.push(startAfter(cursor));
      }
      const q = query(transactionsRef, ...constraints);
      const snapshot = await getDocs(q);
      return snapshot.docs || [];
    });

  try {
    let cursor = null;
    while (true) {
      const docs = await fetchPage(cursor);
      if (!Array.isArray(docs) || docs.length === 0) {
        return false;
      }

      for (const txDoc of docs) {
        const data = typeof txDoc?.data === 'function' ? txDoc.data() : txDoc?.data || txDoc;
        if (data?.isDeleted !== true) {
          return true;
        }
      }

      if (docs.length < pageSize) {
        return false;
      }

      cursor = docs[docs.length - 1];
    }
  } catch (error) {
    console.error('Error checking provider transactions:', error);
    throw new Error('No se pudo verificar si el proveedor tiene transacciones asociadas');
  }
}

/**
 * Elimina un proveedor tras validar permisos, bloquear doble envío en vuelo y comprobar
 * transacciones asociadas (con doble verificación acotada antes de deleteDoc).
 * Nota: Firestore Client SDK no soporta queries dentro de `runTransaction`; la protección
 * acota la ventana TOCTOU en el cliente y falla en modo cerrado ante cualquier error.
 */
export async function deleteProviderWithIntegrity(id, user = null, deps = {}) {
  const cleanId = typeof id === 'string' ? id.trim() : '';
  if (!cleanId) {
    throw new Error('ID de proveedor inválido');
  }

  // Check if user has permission to delete (contador and director_general roles cannot delete)
  if (user && ['contador', 'director_general'].includes(user.role)) {
    throw new Error('No tienes permisos para eliminar proveedores');
  }

  const locks = deps.inFlightDeletes || inFlightDeletes;
  if (locks.has(cleanId)) {
    throw new Error('Ya existe una eliminación en curso para este proveedor');
  }

  locks.add(cleanId);
  try {
    const checkAssociated =
      deps.hasAssociatedTransactions ||
      ((pid) => checkProviderHasAssociatedTransactions(pid, deps));

    const hasTransactions = await checkAssociated(cleanId);
    if (hasTransactions) {
      throw new Error('No se puede eliminar el proveedor porque tiene transacciones asociadas');
    }

    const verifyProviderExists =
      deps.verifyProviderExists ||
      (async (pid) => {
        const dbSvc = deps.db || db;
        const snap = await getDoc(doc(dbSvc, COLLECTION_NAME, pid));
        return snap.exists();
      });

    const exists = await verifyProviderExists(cleanId);
    if (!exists) {
      throw new Error('Proveedor no encontrado');
    }

    // Re-verificación inmediata antes del borrado para acotar la ventana TOCTOU
    const recheckHasTransactions = await checkAssociated(cleanId);
    if (recheckHasTransactions) {
      throw new Error('No se puede eliminar el proveedor porque tiene transacciones asociadas');
    }

    const performDelete =
      deps.deleteProviderDoc ||
      (async (pid) => {
        const dbSvc = deps.db || db;
        await deleteDoc(doc(dbSvc, COLLECTION_NAME, pid));
      });

    await performDelete(cleanId);
    return true;
  } catch (error) {
    console.error('Error deleting provider:', error);
    throw error;
  } finally {
    locks.delete(cleanId);
  }
}

export const providerService = {
  // Create a new provider
  async create(providerData) {
    try {
      const docRef = await addDoc(collection(db, COLLECTION_NAME), {
        ...providerData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      
      return { id: docRef.id, ...providerData };
    } catch (error) {
      console.error('Error creating provider:', error);
      throw new Error('Error al crear el proveedor');
    }
  },

  // Get provider by ID
  async getById(id) {
    try {
      const docRef = doc(db, COLLECTION_NAME, id);
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        return { id: docSnap.id, ...docSnap.data() };
      } else {
        throw new Error('Proveedor no encontrado');
      }
    } catch (error) {
      console.error('Error getting provider:', error);
      throw new Error('Error al obtener el proveedor');
    }
  },

  // Get all providers
  async getAll(searchTerm = '') {
    try {
      let q = collection(db, COLLECTION_NAME);
      q = query(q, orderBy('name', 'asc'));
      
      const querySnapshot = await getDocs(q);
      let providers = [];
      
      querySnapshot.forEach((doc) => {
        providers.push({ id: doc.id, ...doc.data() });
      });
      
      // Filter by search term if provided
      if (searchTerm) {
        const searchLower = searchTerm.toLowerCase();
        providers = providers.filter(provider => 
          provider.name.toLowerCase().includes(searchLower) ||
          (provider.rfc && provider.rfc.toLowerCase().includes(searchLower)) ||
          (provider.phone && provider.phone.includes(searchTerm))
        );
      }
      
      return providers;
    } catch (error) {
      console.error('Error getting providers:', error);
      throw new Error('Error al obtener los proveedores');
    }
  },

  // Update provider
  async update(id, updateData) {
    try {
      const docRef = doc(db, COLLECTION_NAME, id);
      await updateDoc(docRef, {
        ...updateData,
        updatedAt: serverTimestamp()
      });
      
      return { id, ...updateData };
    } catch (error) {
      console.error('Error updating provider:', error);
      throw new Error('Error al actualizar el proveedor');
    }
  },

  // Delete provider
  async delete(id, user = null) {
    return deleteProviderWithIntegrity(id, user);
  },

  // Check if provider has active (non-deleted) associated transactions
  async hasAssociatedTransactions(providerId) {
    return checkProviderHasAssociatedTransactions(providerId);
  },

  // Validate provider data
  validateProviderData(providerData) {
    const errors = {};
    
    // Only name is required
    if (!providerData.name || providerData.name.trim() === '') {
      errors.name = 'El nombre es requerido';
    }
    
    // RFC is optional, but if provided, validate format
    if (providerData.rfc && providerData.rfc.trim() !== '' && !/^[A-Z&Ñ]{3,4}[0-9]{6}[A-Z0-9]{3}$/.test(providerData.rfc)) {
      errors.rfc = 'El RFC no tiene un formato válido';
    }
    
    // Validate contacts
    if (providerData.contacts && providerData.contacts.length > 0) {
      providerData.contacts.forEach((contact, index) => {
        if (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) {
          errors[`contact_${index}_email`] = 'Email no válido';
        }
      });
    }
    
    // Validate bank accounts
    if (providerData.bankAccounts && providerData.bankAccounts.length > 0) {
      providerData.bankAccounts.forEach((account, index) => {
        if (account.clabe && !/^[0-9]{18}$/.test(account.clabe)) {
          errors[`account_${index}_clabe`] = 'CLABE debe tener 18 dígitos';
        }
      });
    }
    
    return {
      isValid: Object.keys(errors).length === 0,
      errors
    };
  },

  // Get providers for dropdown/select
  async getForSelect() {
    try {
      const providers = await this.getAll();
      return providers.map(provider => ({
        value: provider.id,
        label: provider.name,
        rfc: provider.rfc
      }));
    } catch (error) {
      console.error('Error getting providers for select:', error);
      throw new Error('Error al obtener proveedores');
    }
  }
};