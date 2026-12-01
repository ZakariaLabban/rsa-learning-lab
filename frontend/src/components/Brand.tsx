import { Link } from 'react-router-dom';

// the RSAcademy mark: a key whose bow is two linked rings, the primes p and q that
// make every RSA key. it is drawn in the text colour, so it follows the theme
export function BrandMark() {
  return (
    <svg className="lab-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <circle cx="8.4" cy="16" r="4.8" />
      <circle cx="14.6" cy="16" r="4.8" />
      <path d="M19.4 16h9.4M24.3 16v4.2M28.8 16v3.4" />
    </svg>
  );
}

export function Brand() {
  return (
    <Link to="/" className="brand">
      <BrandMark />
      <span className="brand-name">RSAcademy</span>
    </Link>
  );
}
