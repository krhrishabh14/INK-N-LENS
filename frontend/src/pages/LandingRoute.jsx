import React, { useCallback } from 'react';
import LandingPage from '../components/LandingPage';

export default function LandingRoute({
  onNavigate,
  onLaunchStudio,
  onOpenTool,
  onOpenPricing,
}) {
  const navigateTo = useCallback(
    (path, state) => {
      if (typeof onNavigate === 'function') {
        onNavigate(path, state);
        return;
      }
      if (typeof window !== 'undefined') {
        const url = state?.tool
          ? `${path}?tool=${encodeURIComponent(state.tool)}`
          : path;
        window.history.pushState(state ?? null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    },
    [onNavigate]
  );

  const handleLaunchStudio = useCallback(() => {
    if (typeof onLaunchStudio === 'function') {
      onLaunchStudio();
      return;
    }
    navigateTo('/studio');
  }, [onLaunchStudio, navigateTo]);

  const handleOpenTool = useCallback(
    (toolName) => {
      if (typeof onOpenTool === 'function') {
        onOpenTool(toolName);
        return;
      }
      navigateTo('/studio', { tool: toolName });
    },
    [onOpenTool, navigateTo]
  );

  const handleOpenPricing = useCallback(() => {
    if (typeof onOpenPricing === 'function') {
      onOpenPricing();
      return;
    }
    navigateTo('/pricing');
  }, [onOpenPricing, navigateTo]);

  return (
    <LandingPage
      onLaunchStudio={handleLaunchStudio}
      onOpenTool={handleOpenTool}
      onOpenPricing={handleOpenPricing}
    />
  );
}
