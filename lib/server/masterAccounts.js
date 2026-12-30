/**
 * Registro explícito de las 8 cuentas MASTER verificadas en Elíseos (elise-7e942).
 * NUNCA identificar MASTER por `rol === 'admin'` ni por `email.includes('admin')`.
 */

export const VERIFIED_MASTER_ACCOUNTS = [
  {
    uid: '9ra1gfd7VlaPSBUq7GkNPQfw3Ve2',
    email: 'eduardo.fajardo@solucioncorporativa.com',
    nombre: 'Eduardo Fajardo',
  },
  {
    uid: '2chqB1Eh0FQmkQgC71ZGb8ONBbj1',
    email: 'luis.hernandez@solucioncorporativa.com',
    nombre: 'Luis Hernandez',
  },
  {
    uid: '9YyyH3xi59Ucy2uJIvXJ5fa88l33',
    email: 'ariana.garcia@solucioncorporativa.com',
    nombre: 'Ariana Garcia',
  },
  {
    uid: 'bni3CsBrJLZjR3hyIFdY5qc8w3F3',
    email: 'pedro.garcia@solucioncorporativa.com',
    nombre: 'Pedro Garcia',
  },
  {
    uid: 'vye9tk7dmFMIh8P61HUI3Lxv1h12',
    email: 'octavio.fajardo@solucioncorporativa.com',
    nombre: 'Octavio Fajardo',
  },
  {
    uid: 'kYWFZ4xY5YY1fM5BTDcrc2wsgk33',
    email: 'admin@prueba.com',
    nombre: 'Administrador ELÍSEO',
  },
  {
    uid: 'n2koK2pgAJh1AxX3Hk5QhnhBrrd2',
    email: 'desarrollo@proyectosb.mx',
    nombre: 'PROYECTOSB',
  },
  {
    uid: 'Zy7ZqJtGdyMR0nAhnsvzBt4ATUx2',
    email: 'gabo.hernandez09@gmail.com',
    nombre: 'Gabriel Hernandez Flores',
  },
];

const MASTER_BY_UID = VERIFIED_MASTER_ACCOUNTS.reduce((acc, item) => {
  acc[item.uid] = item.email.toLowerCase();
  return acc;
}, {});

/**
 * Verifica que tanto UID como email coincidan exactamente con una de las 8 cuentas MASTER.
 */
export function isVerifiedMasterIdentity(uid, email) {
  if (!uid || !email) return false;
  const expectedEmail = MASTER_BY_UID[uid];
  if (!expectedEmail) return false;
  return String(email).trim().toLowerCase() === expectedEmail;
}
