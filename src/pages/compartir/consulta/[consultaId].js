import React from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { FileText, ShieldAlert } from 'lucide-react';
import ConsultaReadView from '@/components/ConsultaReadView';

export async function getServerSideProps(context) {
  const { loadAuthorizedConsultaForShare } = await import(
    '../../../../lib/server/clinicalShareLinks.js'
  );
  return loadAuthorizedConsultaForShare(context);
}

const SharedConsultaPage = ({
  unauthorized = false,
  statusCode = 200,
  error = null,
  consulta = null,
  cliente = null,
}) => {
  if (unauthorized) {
    return (
      <>
        <Head>
          <title>Acceso restringido - Elíseos Box & Fitness</title>
          <meta name="robots" content="noindex, nofollow" />
        </Head>
        <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-lg p-8 text-center max-w-md space-y-4">
            <ShieldAlert size={56} className="mx-auto text-amber-500" />
            <h2 className="text-2xl font-bold text-gray-800">Acceso restringido</h2>
            <p className="text-gray-600">
              {error || 'Esta información clínica es privada y requiere autorización.'}
            </p>
            <div className="pt-2 flex justify-center gap-3">
              {statusCode === 401 && (
                <Link
                  href="/portal/login"
                  className="px-4 py-2 bg-teal-600 text-white rounded-lg text-sm font-medium hover:bg-teal-700"
                >
                  Iniciar sesión
                </Link>
              )}
            </div>
          </div>
        </div>
      </>
    );
  }

  if (error || !consulta) {
    return (
      <>
        <Head>
          <title>Error - Elíseos Box & Fitness</title>
          <meta name="robots" content="noindex, nofollow" />
        </Head>
        <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-lg p-8 text-center max-w-md">
            <FileText size={64} className="mx-auto text-gray-300 mb-4" />
            <h2 className="text-2xl font-bold text-gray-800 mb-2">
              {error || 'Consulta no encontrada'}
            </h2>
            <p className="text-gray-600">No pudimos cargar la información de esta consulta.</p>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <Head>
        <title>{`Consulta - ${cliente?.nombre || 'Miembro'} - Elíseos Box & Fitness`}</title>
        <meta name="description" content="Consulta clínica de Elíseos Box & Fitness" />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 py-8 px-4">
        <ConsultaReadView consulta={consulta} cliente={cliente} />
      </div>
    </>
  );
};

export default SharedConsultaPage;
