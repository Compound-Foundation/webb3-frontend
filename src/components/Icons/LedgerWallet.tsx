export const LedgerWallet = ({ className = '' }: { className?: string }) => {
  return (
    <svg
      fill="none"
      className={`svg ${className}`}
      xmlns="http://www.w3.org/2000/svg"
      xmlnsXlink="http://www.w3.org/1999/xlink"
      viewBox="0 0 32 32"
    >
      <rect width="32" height="32" fill="url(#pattern-ledger)"></rect>{' '}
      <defs>
        <pattern id="pattern-ledger" patternContentUnits="objectBoundingBox" width="1" height="1">
          <use xlinkHref="#image0_660_2014" transform="scale(0.0025)"></use>{' '}
        </pattern>
        <image
          id="image0_660_2014"
          width="400"
          height="400"
          xlinkHref="data:image/webp;base64,UklGRk4CAABXRUJQVlA4TEICAAAvf8AfAIWk27YN69nn3FuxbfwAu2d+CLq2nfwAGz27l5G2bafl9Gw7eah6dcKqU+++tBjR/wnAf/8nTQnGowRdIuQxIUEmZxjtjx85qnvodCk4GmH5yUPHjsY/duzIiZ3l2BmD3qI/GTYa45iovygLcqdb4Ae5UCOQcfEOSKAR+n5wx3Opu+Tk/aOnio9eDIWJs+Plo6exnz17nA7lnmNZWV2tTg3FmuUQlyrXqqFYs/olKQALQXD4bCFYQmVIU4FUmc4VgsXw4Czh948wEyrRjxNjnA3Du2Vc6iE5WYYyCmQIABtKyuC8yIOy5FCXt8/fzYWnAKpYo1r1spwY04HXry+XhTNA2Qb1G1YBKVgsfXL/cRuYpEA169WrTSjAFhtFpGMeFEAmJqW1YTbXIR+IiNxSt1gnvuRFwf5XgE7scUSiX1ArRDf0ywnP7Nm/76d7D3UmU4DIWGsNs8oaP+VL9BJYBWJrrcfkjsH3VsPDdondX4UZAJidIWo8edzkzmwUGIM3r98Qef3mFjAKRIMmTRzqkTMGvUVkNTyFvCVcEXntgdzpFqSChUpsYpPS6SC47VR3ycpipTwlnBO599vXElPOaFI8NprWnC8Ec+H0afd82dGrqE/83kWNQNEIHUqLiuMXFd10LxTtSbDRGEdFOedYNz/rZ1JpxU+ZMTBxdqU/peOnUtmMf8upfqI/FTbOKVF/V5acIW4+a8ZM3elzWhFHIxo4a+o01akzRnoenGXkMSFBZndAVp9iwVh9/Pd/0g=="
        ></image>
      </defs>
    </svg>
  );
};
