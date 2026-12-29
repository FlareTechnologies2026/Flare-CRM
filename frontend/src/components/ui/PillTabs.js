import React from 'react';
import UnderlineTabs from './UnderlineTabs';

// Section tabs, in the same plain underlined style as the rest of the app
const PillTabs = ({ options, value, onChange, label, className = '' }) => (
  <UnderlineTabs label={label} options={options} value={value} onChange={onChange}
    className={`max-w-full overflow-x-auto [scrollbar-width:none] ${className}`} />
);

export default PillTabs;
