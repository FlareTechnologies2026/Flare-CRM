import React from 'react';
import { useTheme } from '../../context/ThemeContext';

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
  const { isDarkMode } = useTheme();

  return (
    <div>
      <svg className="absolute h-0 w-0" aria-hidden="true" focusable="false">
        {LINES.filter((l) => !l.fixed).map(({ key, cut }) => (
          <filter key={key} id={`logo-cutout-${key}`} colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values={matrix(isDarkMode, cut)} />
            {/* keep the result inside the image; the filter area is larger than it */}
            <feComposite operator="in" in2="SourceAlpha" />
          </filter>
        ))}
      </svg>
      <div className="grid grid-cols-3 divide-x divide-black/20 dark:divide-white/40" role="group" aria-label="Business lines">
        {LINES.map(({ key, category, label, light, dark, fixed, size }) => (
          <button
            key={key} type="button" aria-label={label} aria-pressed={value === category}
            onClick={() => onSelect(category)}
            className="group relative flex h-16 min-w-0 items-center justify-center overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-flare-violet sm:h-24 lg:h-36"
          >
            <img
              src={`${LOGO_DIR}${fixed || (isDarkMode ? dark : light)}`} alt="" draggable="false"
              style={fixed ? undefined : { filter: `url(#logo-cutout-${key})` }}
              className={`${size} w-auto max-w-full object-contain transition-transform duration-300 group-hover:scale-105 group-active:scale-95 ${value === category ? 'scale-105' : ''}`}
            />
            <span aria-hidden="true" className={`absolute bottom-0 h-0.5 rounded-full bg-flare-violet transition-all duration-300 ${value === category ? 'w-24' : 'w-0'}`} />
          </button>
        ))}
      </div>
    </div>
  );
};

export default BusinessLineLogos;
