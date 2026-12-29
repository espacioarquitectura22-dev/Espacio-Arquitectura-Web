export const EA_LOGO_DARK = `${import.meta.env.BASE_URL}assets/aistudio/image_3c2fe2f2.png`;
export const EA_ISOTIPO_LIGHT = `${import.meta.env.BASE_URL}assets/aistudio/image_93f1cb4e.png`;

/**
 * Muestra el isotipo oficial EA adaptándose limpiamente a modo claro y oscuro
 * usando directamente los archivos de marca proporcionados por el usuario.
 */
export function BrandIsotipo({
  sizeClass = 'w-9 h-9',
  className = '',
}: {
  sizeClass?: string;
  className?: string;
}) {
  return (
    <img
      src={EA_ISOTIPO_LIGHT}
      alt="Isotipo Espacio Arquitectura"
      referrerPolicy="no-referrer"
      className={`${sizeClass} object-contain select-none shrink-0 mix-blend-multiply dark:invert dark:mix-blend-screen ${className}`}
    />
  );
}

/**
 * Lockup horizontal oficial para la barra lateral y encabezados de marca.
 * Combina el isotipo original con la tipografía geométrica en minúsculas "espacio arquitectura"
 * y el descriptor espaciado "DISEÑO & CONSTRUCCIÓN".
 */
export function BrandLockup({
  showTagline = true,
  compact = false,
  className = '',
}: {
  showTagline?: boolean;
  compact?: boolean;
  className?: string;
}) {
  if (compact) {
    return (
      <div className={`flex items-center justify-center ${className}`}>
        <BrandIsotipo sizeClass="w-8 h-8" />
      </div>
    );
  }

  return (
    <div className={`flex items-center gap-2.5 min-w-0 ${className}`}>
      <BrandIsotipo sizeClass="w-8 h-8" />
      <div className="min-w-0 leading-none">
        <div className="font-display text-[15px] font-medium tracking-[-0.015em] text-[#1A1A1A] dark:text-[#FFFFFF] truncate lowercase">
          espacio arquitectura
        </div>
        {showTagline && (
          <div className="text-[8.5px] font-medium tracking-[0.21em] uppercase text-[#6E6E6E] dark:text-[#A3A3A3] mt-1 truncate">
            Diseño &amp; Construcción
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Logotipo completo oficial sobre fondo negro carbón #1A1A1A (exactamente como el archivo entregado).
 */
export function BrandFullLogoDark({
  className = 'w-full max-w-sm',
}: {
  className?: string;
}) {
  return (
    <img
      src={EA_LOGO_DARK}
      alt="espacio arquitectura — Diseño & Construcción"
      referrerPolicy="no-referrer"
      className={`object-contain select-none ${className}`}
    />
  );
}
