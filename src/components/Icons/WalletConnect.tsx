export const WalletConnect = ({ className = '' }: { className?: string }) => {
  return (
    <svg
      fill="none"
      className={`svg ${className}`}
      xmlns="http://www.w3.org/2000/svg"
      xmlnsXlink="http://www.w3.org/1999/xlink"
      viewBox="0 0 32 32"
    >
      <rect width="32" height="32" fill="url(#pattern-walletconnect)"></rect>
      <defs>
        <pattern id="pattern-walletconnect" patternContentUnits="objectBoundingBox" width="1" height="1">
          <use xlinkHref="#image0_660_2005" transform="scale(0.00195312)"></use>
        </pattern>
        <image
          id="image0_660_2005"
          width="512"
          height="512"
          xlinkHref="data:image/webp;base64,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"
        ></image>
      </defs>
    </svg>
  );
};
