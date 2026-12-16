import React from 'react';
import {SharePopover} from '../../shared/SharePopover.jsx';
import {localizedPath} from '../../lib/languagePath.js';

export function HeatmapShare({lang, portalContainer}) {
  const title = lang === 'ru' ? 'Карта рынка' : lang === 'uz' ? 'Bozor xaritasi' : 'Market map';
  return <SharePopover className="heatmap-share-toggle" lang={lang} title={`${title} | UZStock`} text={title}
    getUrl={() => `${window.location.origin}${localizedPath('/heatmap', lang)}`} portalContainer={portalContainer} />;
}
