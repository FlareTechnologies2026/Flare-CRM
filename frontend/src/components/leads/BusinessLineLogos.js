import React from 'react';

const LOGO_DIR = '/admin/Flare%20companies%20logo%20black%20and%20white/Flare%20companies%20logo%20black%20and%20white/';

// The artwork sits in canvases with different padding, so each image has its own height to make the logos look the same size.
// `fixed` logos are transparent, full-colour images shown as they are in light and dark mode.
// The others have a light and a dark file; `cut` is the brightness (0-1) that separates the white logo from the checkerboard painted into its file.
const LINES = [
  { key: 'flare', category: 'general_marketing', label: 'Flare Technology', fixed: 'flare-logo.webp', size: 'h-9 sm:h-12 lg:h-20' },
  { key: 'cosmos', category: 'cosmo', label: 'Cosmos', light: 'cosmo%20logo%20black.png', dark: 'cosmo%20logo%20white.png', cut: 0.9, size: 'h-14 sm:h-20 lg:h-[116px]' },
  { key: 'custom', category: 'custom_development', label: 'Custom Development', fixed: 'custom-development-logo.webp', size: 'h-[88px] sm:h-[130px] lg:h-[184px]' },
];
const BLACK_CUT = 0.65;
const EDGE = 12; // how sharply the background fades out

// The logo files have no transparency. These matrices turn brightness into alpha: light mode keeps the dark pixels
// as black, dark mode keeps the bright pixels as white. Remove this once transparent logo files replace them.
const matrix = (isDark, cut) => (isDark
  ? `0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  ${EDGE} 0 0 0 ${-EDGE * cut}`
  : `0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${-EDGE} 0 0 0 ${EDGE * BLACK_CUT}`);

// `value` is the page's category filter; picking a logo sets it
const BusinessLineLogos = ({ value, onSelect }) => {
  return (
    <div>
      <svg className="absolute h-0 w-0" aria-hidden="true" focusable="false">
        {LINES.filter((l) => !l.fixed).flatMap(({ key, cut }) => [false, true].map((isDark) => (
          <filter key={`${key}-${isDark}`} id={`logo-cutout-${key}-${isDark ? 'dark' : 'light'}`} colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values={matrix(isDark, cut)} />
            {/* keep the result inside the image; the filter area is larger than it */}
            <feComposite operator="in" in2="SourceAlpha" />
          </filter>
        )))}
      </svg>
      <div className="grid grid-cols-3 divide-x divide-black/20 dark:divide-white/40" role="group" aria-label="Business lines">
        {LINES.map(({ key, category, label, light, dark, fixed, size }) => (
          <button
            key={key} type="button" aria-label={label} aria-pressed={value === category}
            onClick={() => onSelect(category)}
            className="group relative flex h-16 min-w-0 items-center justify-center overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-flare-violet sm:h-24 lg:h-36"
          >
            {/* Both theme versions stay loaded, so switching never waits for a download */}
            {(fixed ? [{ file: fixed, show: '' }] : [
              { file: light, show: 'dark:hidden', filter: `url(#logo-cutout-${key}-light)` },
              { file: dark, show: 'hidden dark:block', filter: `url(#logo-cutout-${key}-dark)` }
            ]).map(({ file, show, filter }) => (
              <img
                key={file} src={`${LOGO_DIR}${file}`} alt="" draggable="false"
                style={filter ? { filter } : undefined}
                className={`${show} ${size} w-auto max-w-full object-contain transition-transform duration-300 group-hover:scale-105 group-active:scale-95 ${value === category ? 'scale-105' : ''}`}
              />
            ))}
            <span aria-hidden="true" className={`absolute bottom-0 h-0.5 rounded-full bg-flare-violet transition-all duration-300 ${value === category ? 'w-24' : 'w-0'}`} />
          </button>
        ))}
      </div>
    </div>
  );
};

export default BusinessLineLogos;
