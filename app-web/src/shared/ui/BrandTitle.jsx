import React from 'react';
import { MetalFx } from 'metal-fx-text';
import haishUrl from '../../../assets/ui/brand-haish.svg';
import agentUrl from '../../../assets/ui/brand-agent.svg';
import { ErrorBoundary } from './ErrorBoundary.jsx';

// Fixed brand artwork, not a redistributable system font. Both paths use the
// same outlines, including when the GPU is unavailable.
function AnimatedBrand() {
  const [image, setImage] = React.useState(null);
  React.useEffect(() => {
    const asset = new Image();
    let live = true;
    asset.onload = () => { if (live) setImage(asset); };
    asset.src = haishUrl;
    return () => { live = false; };
  }, []);
  const mask = React.useCallback((context, width, height) => {
    if (image) context.drawImage(image, 0, 0, width, height);
  }, [image]);
  const artwork = <img src={haishUrl} alt="" width="60.827" height="30" />;
  if (!image) return artwork;
  return <MetalFx className="brand-metal" theme="dark" preset="chromatic" strength={0.62} shaderScale={2.8} disableGlow mask={mask}>{artwork}</MetalFx>;
}

export function BrandTitle({ reducedMotion }) {
  const artwork = <img src={haishUrl} alt="" width="60.827" height="30" />;
  return <div className="topbar-title" role="img" aria-label="Haish Agent">
    <span className="brand-haish">{reducedMotion ? artwork : <ErrorBoundary fallback={artwork}><AnimatedBrand /></ErrorBoundary>}</span>
    <img src={agentUrl} alt="" width="64.382" height="30" />
  </div>;
}
