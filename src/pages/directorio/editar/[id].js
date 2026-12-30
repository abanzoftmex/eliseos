import React from 'react';
import { useRouter } from 'next/router';
import DirectorioForm from '../../../components/DirectorioForm';

export default function EditarDirectorio({ profesional, accountSummary }) {
  const router = useRouter();

  if (router.isFallback) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Cargando información...</p>
        </div>
      </div>
    );
  }

  if (!profesional) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-gray-800 mb-2">Profesional no encontrado</h2>
          <button
            onClick={() => router.push('/directorio')}
            className="px-6 py-2 bg-cyan-600 text-white rounded-lg hover:bg-cyan-700 transition-colors"
          >
            Volver al Directorio
          </button>
        </div>
      </div>
    );
  }

  return <DirectorioForm profesional={profesional} mode="edit" accountSummary={accountSummary} />;
}

export async function getServerSideProps(context) {
  const { requirePageAuth } = await import('../../../../lib/server/requirePageAuth');
  const auth = await requirePageAuth(context, {
    permission: 'directorio.edit',
  });
  if (!auth.authorized) {
    return auth.result;
  }

  const { id } = context.params;

  try {
    const { adminDb } = await import('../../../core/firebase/admin');
    const { isVerifiedMasterIdentity } = await import('../../../../lib/server/masterAccounts');
    const { resolveEffectivePermissions } = await import('../../../../lib/permissions/resolver');

    const profesionalSnap = await adminDb.collection('directorio').doc(id).get();

    if (!profesionalSnap.exists) {
      return {
        redirect: {
          destination: '/directorio',
          permanent: false,
        },
      };
    }

    const profesionalData = {
      id: profesionalSnap.id,
      ...profesionalSnap.data()
    };

    let accountSummary = null;
    if (profesionalData.userId) {
      const userSnap = await adminDb.collection('users').doc(profesionalData.userId).get();
      if (userSnap.exists) {
        const uDoc = userSnap.data() || {};
        const isMaster = uDoc.isMaster === true && isVerifiedMasterIdentity(profesionalData.userId, uDoc.email);
        accountSummary = {
          uid: profesionalData.userId,
          email: uDoc.email || profesionalData.email || '',
          activo: uDoc.activo !== false,
          isMaster,
          permissionTemplate: uDoc.permissionTemplate || null,
          permissions: resolveEffectivePermissions({ userDoc: uDoc, isMaster }),
        };
      }
    }

    return {
      props: {
        title: `Editar ${profesionalData.nombre} ${profesionalData.apellidoPaterno} - Elíseos Box & Fitness`,
        breadcrumbs: [
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Coaches/Staff', href: '/directorio' },
          { label: `${profesionalData.nombre} ${profesionalData.apellidoPaterno}`, href: `/directorio/${id}` },
          { label: 'Editar', href: `/directorio/editar/${id}`, isLast: true }
        ],
        showBreadcrumbs: true,
        requireAuth: true,
        requiredPermission: 'directorio.edit',
        profesional: profesionalData,
        accountSummary
      }
    };
  } catch (error) {
    console.error('Error fetching profesional:', error);
    return {
      redirect: {
        destination: '/directorio',
        permanent: false,
      },
    };
  }
}
