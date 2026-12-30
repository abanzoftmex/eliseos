import React from 'react';
import DirectorioForm from '../../components/DirectorioForm';

export default function NuevoContactoPage() {
  return <DirectorioForm mode="create" />;
}

// Server-side props para protección de ruta
export async function getServerSideProps(context) {
  const { requirePageAuth } = await import('../../../lib/server/requirePageAuth');
  const auth = await requirePageAuth(context, { permission: 'directorio.create' });
  if (!auth.authorized) {
    return auth.result;
  }

  return {
    props: {
      title: "Nuevo Coach / Staff - Elíseos Box & Fitness",
      breadcrumbs: [
        { label: 'Dashboard', href: '/dashboard' },
        { label: 'Coaches/Staff', href: '/directorio' },
        { label: 'Nuevo Registro', href: '/directorio/nuevo', isLast: true }
      ],
      showBreadcrumbs: true,
      requireAuth: true,
      requiredPermission: 'directorio.create'
    }
  };
}
