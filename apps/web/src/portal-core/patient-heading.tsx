import { Link } from 'react-router';
import type { ReactNode, Ref } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { clinicFromUrl, type Clinic } from './identity';

export function PatientTools({ clinic, children }: { clinic: Clinic; children?: ReactNode }) {
  return (
    <div className="patient-tools">
      <Link
        className="room-link"
        aria-label="Back to My visits"
        to={'/patient?clinic=' + clinic + '&view=visits'}
      >
        <ArrowLeft size={16} aria-hidden /> My visits
      </Link>
      {children}
    </div>
  );
}

type HeadingProps = {
  title: string;
  children?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
};

export function PatientHeading({ title, children, headingRef }: HeadingProps) {
  return (
    <div className="patient-intro">
      <div>
        <h1 className="cf-title" id="patient-heading" tabIndex={-1} ref={headingRef}>
          {title}
        </h1>
        {children}
      </div>

      <svg
        className="harbour"
        aria-hidden="true"
        viewBox="0 0 500 116"
        preserveAspectRatio="xMaxYMax meet"
      >
        <defs>
          <linearGradient id="cf-fog">
            <stop stopColor="var(--color-canvas)" offset="0" />
            <stop stopColor="var(--color-canvas)" stopOpacity="0" offset=".34" />
            <stop stopColor="var(--color-canvas)" stopOpacity="0" offset=".93" />
            <stop stopColor="var(--color-canvas)" offset="1" />
          </linearGradient>
          <linearGradient id="cf-bay" x2="0" y2="1">
            <stop stopColor="#c4d8cc" />
            <stop offset="1" stopColor="var(--color-canvas)" />
          </linearGradient>
        </defs>
        <circle cx="316" cy="61" r="36" fill="#f1996f" />
        <path
          fill="#f9e5d3"
          d="M0 75Q36 52 73 66T166 69Q212 58 262 69T377 58Q424 41 500 65V93H0Z"
        />
        <path
          fill="#dfac91"
          opacity=".54"
          d="M0 81Q25 77 69 74Q96 62 140 72T245 76Q277 72 320 66T417 64Q455 58 500 65V88H0Z"
        />
        <path fill="#c4d8cc" d="M0 89Q63 61 123 75T217 81T348 77T434 78L500 70V95H0Z" />
        <path fill="url(#cf-bay)" d="M0 85H500V111H0Z" />
        <g fill="none" stroke="#966453" strokeWidth="1.5">
          <path d="M232 31q5 -2 9 3q3 -6 8 -5M267 45q3 -1 6 2q3 -4 7 -3M220 44q4 -1 7 2q2 -4 5 -4" />
          <path d="M80 80Q166 7 252 80M80 80Q166 -6 252 80" strokeWidth="2" />
          <path
            d="M108 58V72M118 52V72M128 49V72M138 46V72M148 44V72M158 43V72M168 43V72M178 43V72M188 45V72M198 47V72M208 50V72M218 55V72M228 61V72"
            strokeWidth="1"
          />
          <path d="M66 73H266" strokeWidth="3" />
        </g>
        <g fill="#966453">
          <path d="M90 83L91 51H100L101 83ZM232 83L233 51H242L243 83ZM68 80L116 79L129 86H46ZM218 86L225 79H261L277 86Z" />
          <path fill="var(--color-paper)" opacity=".5" d="M93 54h3v19h-3zM235 54h3v19h-3z" />
        </g>
        <g fill="var(--color-paper)" stroke="#966453" strokeWidth="1.2">
          <path d="M319 81Q316 66 294 62Q311 74 311 81ZM341 82Q332 55 301 50Q319 67 322 82Z" />
          <path d="M360 82Q355 42 315 33Q333 53 335 82ZM356 82Q363 56 390 51Q376 66 371 82Z" />
          <path d="M331 82Q342 65 355 66Q344 74 343 82ZM352 82Q367 62 381 63Q368 69 367 82ZM373 82Q382 68 402 67Q390 72 388 82Z" />
          <path
            d="M318 79Q322 72 330 70M334 70Q328 50 319 39M356 71Q353 61 348 57"
            strokeWidth=".8"
          />
        </g>
        <path fill="#966453" d="M288 86V83L305 82L316 78H389L407 81H413V86Z" />
        <g fill="none" strokeWidth="1.5">
          <path
            stroke="#658779"
            opacity=".65"
            d="M24 88H115M91 92H164M129 88H143M192 88H226M160 96H191M217 92H265M281 101H360M329 95H426M398 91H457M192 103H253M133 100H146"
          />
          <path
            stroke="#f1996f"
            d="M269 88H339M305 92H391M254 96H314M310 105H341M222 90H230M372 100H400"
          />
          <path
            stroke="var(--color-paper)"
            strokeWidth="2"
            d="M32 86H86M269 93H298M181 90H212M313 89H351M225 98H294M392 88H413M145 94H162"
          />
        </g>
        <path
          fill="#658779"
          d="M500 66Q463 62 448 73Q431 70 415 81L401 85L435 87L423 89L500 93ZM0 57Q26 59 44 74Q68 76 86 89H0Z"
        />
        <g stroke="var(--color-success)" fill="var(--color-success)" strokeWidth="1.4">
          <path
            fill="none"
            d="M490 94Q449 58 456 26M467 65Q438 40 420 41M460 48Q473 22 489 21M465 65Q469 53 489 49"
          />
          <path d="M457 42Q446 24 456 12Q461 26 457 42ZM455 36Q438 31 436 15Q449 20 455 36ZM430 42Q415 34 398 39Q412 44 430 42ZM442 48Q425 44 415 56Q432 55 442 48ZM456 57Q434 56 431 66Q447 68 456 57ZM465 39Q464 17 478 13Q478 27 465 39ZM471 32Q484 38 496 29Q483 28 471 32ZM472 57Q478 40 492 43Q486 52 472 57Z" />
        </g>
        <rect width="500" height="116" fill="url(#cf-fog)" />
      </svg>
    </div>
  );
}

export function BillingLink() {
  return (
    <Link className="room-link" to={'/patient?clinic=' + clinicFromUrl() + '&view=billing'}>
      Billing <ArrowRight size={16} aria-hidden />
    </Link>
  );
}
