import { Link } from 'react-router-dom';

// the RSA Lab mark: a key whose bow is two linked rings, the primes p and q that
// make every RSA key. colours come from the page, so it flips in the dark theme
export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect className="tile" width="32" height="32" rx="3" />
      <circle className="key" cx="8.9" cy="16" r="4.1" />
      <circle className="key" cx="13.5" cy="16" r="4.1" />
      <path className="key" d="M17.6 16H27.2M22.9 16v3.9M27.2 16v3.1" />
    </svg>
  );
}

export function Brand() {
  return (
    <Link to="/" className="brand">
      <BrandMark />
      <span className="brand-name">RSA Lab</span>
    </Link>
  );
}
