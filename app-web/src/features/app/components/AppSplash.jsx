import React from 'react';

// 启动只经历一次加载。主界面就绪后保留同一张图，整屏淡出结束再卸载。
export function AppSplash({ logoSrc, loading }) {
  const [dismissed, setDismissed] = React.useState(false);
  if (dismissed) return null;

  return (
    <div
      className={`app-shell-loading${loading ? '' : ' is-leaving'}`}
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (!loading && event.target === event.currentTarget) setDismissed(true);
      }}
    >
      <img className="app-splash-logo" src={logoSrc} alt="" draggable={false} />
    </div>
  );
}
