import React, {useState} from 'react';
import * as Popover from '@radix-ui/react-popover';
import {ShareIcon, SharePanel} from './Share.jsx';
import './sharePopover.css';

/**
 * A share button that opens the copy-link and messenger menu. `getUrl` is read
 * when the menu opens, so the link is the view as it stands at that moment.
 * `portalContainer` keeps the menu inside a fullscreen element.
 */
export function SharePopover({getUrl, title, text, lang, className, labelClassName, portalContainer, testId}) {
  const [url, setUrl] = useState(null);
  const label = lang === 'ru' ? 'Поделиться' : lang === 'uz' ? 'Ulashish' : 'Share';
  return <Popover.Root open={url !== null} onOpenChange={open => setUrl(open ? getUrl() : null)}>
    <Popover.Trigger asChild>
      <button type="button" className={className} aria-label={label} title={label} data-testid={testId}>
        <ShareIcon />{labelClassName && <span className={labelClassName}>{label}</span>}
      </button>
    </Popover.Trigger>
    <Popover.Portal container={portalContainer}>
      <Popover.Content className="share-popover" aria-label={label} align="end" sideOffset={8} collisionPadding={8}
        onKeyDownCapture={event => {
          // Dismiss sharing before Escape reaches a fullscreen handler.
          if (event.key === 'Escape') { event.stopPropagation(); setUrl(null); }
        }}>
        <SharePanel url={url || ''} title={title} text={text} lang={lang} />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
