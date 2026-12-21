import React from 'react';

interface AvatarProps {
  className?: string;
  cheering?: boolean;
}

export const BluePupAvatar: React.FC<AvatarProps> = ({ className = 'w-12 h-12', cheering = false }) => (
  <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
    {/* Ears */}
    <path d="M24 48 L30 14 Q33 8 40 13 L54 30 Z" fill="#2A4D7C" stroke="#1E3554" strokeWidth="3.5" strokeLinejoin="round" />
    <path d="M31 42 L34 22 L46 33 Z" fill="#F8C89B" />
    <path d="M96 48 L90 14 Q87 8 80 13 L66 30 Z" fill="#2A4D7C" stroke="#1E3554" strokeWidth="3.5" strokeLinejoin="round" />
    <path d="M89 42 L86 22 L74 33 Z" fill="#F8C89B" />
    {/* Head */}
    <rect x="22" y="28" width="76" height="78" rx="34" fill="#63B4EE" stroke="#1E3554" strokeWidth="3.5" />
    {/* Eye patches */}
    <ellipse cx="42" cy="57" rx="14" ry="17" fill="#2A4D7C" />
    <ellipse cx="78" cy="57" rx="14" ry="17" fill="#2A4D7C" />
    {/* Eyebrows */}
    <ellipse cx="42" cy="39" rx="7.5" ry="3.8" fill="#F7C58E" />
    <ellipse cx="78" cy="39" rx="7.5" ry="3.8" fill="#F7C58E" />
    {/* Cream muzzle */}
    <ellipse cx="60" cy="79" rx="30" ry="22" fill="#FFF0D4" />
    {/* Eyes */}
    <ellipse cx="43" cy="57" rx="6.8" ry="8.5" fill="#FFFFFF" />
    <ellipse cx="77" cy="57" rx="6.8" ry="8.5" fill="#FFFFFF" />
    <circle cx="44.5" cy="58" r="3.6" fill="#1E3554" />
    <circle cx="75.5" cy="58" r="3.6" fill="#1E3554" />
    <circle cx="45.8" cy="55.8" r="1.4" fill="#FFFFFF" />
    <circle cx="76.8" cy="55.8" r="1.4" fill="#FFFFFF" />
    {/* Nose & Smile */}
    <ellipse cx="60" cy="71" rx="9.5" ry="6.8" fill="#1E3554" />
    <ellipse cx="57" cy="69" rx="3" ry="1.8" fill="#4E73A3" />
    <path d="M48 84 Q60 95 72 84" fill="none" stroke="#1E3554" strokeWidth="3.5" strokeLinecap="round" />
    {/* Cheeks */}
    <circle cx="34" cy="77" r="4" fill="rgba(255, 130, 145, 0.45)" />
    <circle cx="86" cy="77" r="4" fill="rgba(255, 130, 145, 0.45)" />
    {cheering && (
      <path
        d="M103 20 L106 27 L114 28 L108 33 L109 41 L103 37 L97 41 L98 33 L92 28 L100 27 Z"
        fill="#FFD147"
        stroke="#D8880D"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    )}
  </svg>
);

interface OrangeAvatarProps {
  className?: string;
  withHeadphones?: boolean;
  sleepy?: boolean;
}

export const OrangePupAvatar: React.FC<OrangeAvatarProps> = ({
  className = 'w-12 h-12',
  withHeadphones = false,
  sleepy = false
}) => (
  <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
    {/* Ears */}
    <path d="M26 50 L31 18 Q34 12 41 17 L54 32 Z" fill="#C96629" stroke="#5E2D12" strokeWidth="3.5" strokeLinejoin="round" />
    <path d="M32 44 L35 26 L46 35 Z" fill="#FDE0B6" />
    <path d="M94 50 L89 18 Q86 12 79 17 L66 32 Z" fill="#C96629" stroke="#5E2D12" strokeWidth="3.5" strokeLinejoin="round" />
    <path d="M88 44 L85 26 L74 35 Z" fill="#FDE0B6" />

    {withHeadphones && (
      <path d="M18 62 C18 22 102 22 102 62" fill="none" stroke="#4A9BE8" strokeWidth="7" strokeLinecap="round" />
    )}

    {/* Head */}
    <rect x="24" y="30" width="72" height="75" rx="33" fill="#F7A04D" stroke="#5E2D12" strokeWidth="3.5" />
    {/* Russet Eye Patches */}
    <ellipse cx="43" cy="58" rx="13" ry="15.5" fill="#C96629" />
    <ellipse cx="77" cy="58" rx="13" ry="15.5" fill="#C96629" />
    {/* Eyebrows */}
    <ellipse cx="43" cy="41" rx="7" ry="3.5" fill="#FFE6C2" />
    <ellipse cx="77" cy="41" rx="7" ry="3.5" fill="#FFE6C2" />
    {/* Cream Muzzle */}
    <ellipse cx="60" cy="80" rx="28" ry="21" fill="#FFF4DE" />

    {/* Eyes: sleepy curves or bright open */}
    {sleepy ? (
      <>
        <path d="M37 59 Q43 65 49 59" fill="none" stroke="#FFF4DE" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M71 59 Q77 65 83 59" fill="none" stroke="#FFF4DE" strokeWidth="3.2" strokeLinecap="round" />
      </>
    ) : (
      <>
        <ellipse cx="44" cy="58" rx="6.5" ry="8" fill="#FFFFFF" />
        <ellipse cx="76" cy="58" rx="6.5" ry="8" fill="#FFFFFF" />
        <circle cx="45.5" cy="59" r="3.4" fill="#3A1D0D" />
        <circle cx="74.5" cy="59" r="3.4" fill="#3A1D0D" />
        <circle cx="46.6" cy="56.8" r="1.3" fill="#FFFFFF" />
        <circle cx="75.6" cy="56.8" r="1.3" fill="#FFFFFF" />
      </>
    )}

    {/* Nose & Smile */}
    <ellipse cx="60" cy="72" rx="8.8" ry="6.2" fill="#5E2D12" />
    <ellipse cx="57.5" cy="70.2" rx="2.6" ry="1.5" fill="#9A5430" />
    <path d="M50 84 Q60 93 70 84" fill="none" stroke="#5E2D12" strokeWidth="3.2" strokeLinecap="round" />

    {withHeadphones && (
      <>
        <rect x="12" y="50" width="13" height="26" rx="6.5" fill="#4A9BE8" stroke="#1E3554" strokeWidth="2.8" />
        <rect x="95" y="50" width="13" height="26" rx="6.5" fill="#4A9BE8" stroke="#1E3554" strokeWidth="2.8" />
      </>
    )}
  </svg>
);

export const ParentPupsBadge: React.FC<{ className?: string }> = ({ className = 'w-14 h-10' }) => (
  <svg viewBox="0 0 140 90" className={className} aria-hidden="true">
    {/* Dad Pup (Slate Blue) */}
    <g transform="translate(4, 6)">
      <path d="M14 34 L18 8 L32 22 Z" fill="#2A4D7C" stroke="#1E3554" strokeWidth="3" strokeLinejoin="round" />
      <path d="M58 34 L54 8 L40 22 Z" fill="#2A4D7C" stroke="#1E3554" strokeWidth="3" strokeLinejoin="round" />
      <rect x="12" y="20" width="48" height="52" rx="22" fill="#4E8CC7" stroke="#1E3554" strokeWidth="3" />
      <ellipse cx="36" cy="54" rx="21" ry="15" fill="#F2E4CE" />
      <circle cx="27" cy="40" r="4" fill="#1E3554" />
      <circle cx="45" cy="40" r="4" fill="#1E3554" />
      <ellipse cx="36" cy="49" rx="6" ry="4" fill="#1E3554" />
      <path d="M28 59 Q36 66 44 59" fill="none" stroke="#1E3554" strokeWidth="2.5" strokeLinecap="round" />
    </g>
    {/* Mum Pup (Terracotta Amber) */}
    <g transform="translate(68, 6)">
      <path d="M14 34 L18 8 L32 22 Z" fill="#B55B2D" stroke="#5E2D12" strokeWidth="3" strokeLinejoin="round" />
      <path d="M58 34 L54 8 L40 22 Z" fill="#B55B2D" stroke="#5E2D12" strokeWidth="3" strokeLinejoin="round" />
      <rect x="12" y="20" width="48" height="52" rx="22" fill="#E38A4B" stroke="#5E2D12" strokeWidth="3" />
      <ellipse cx="36" cy="54" rx="20" ry="15" fill="#FFF0D6" />
      <circle cx="27" cy="40" r="4" fill="#3A1D0D" />
      <circle cx="45" cy="40" r="4" fill="#3A1D0D" />
      <ellipse cx="36" cy="49" rx="6" ry="4" fill="#5E2D12" />
      <path d="M28 59 Q36 66 44 59" fill="none" stroke="#5E2D12" strokeWidth="2.5" strokeLinecap="round" />
    </g>
  </svg>
);

export const KeepyUppyBalloon: React.FC<{ className?: string }> = ({ className = 'w-10 h-12' }) => (
  <svg viewBox="0 0 80 100" className={`${className} animate-float-slow`} aria-hidden="true">
    <path d="M40 72 Q35 84 42 96" fill="none" stroke="#8CA4C0" strokeWidth="2.5" strokeLinecap="round" />
    <path d="M35 72 L45 72 L40 66 Z" fill="#E53935" />
    <ellipse cx="40" cy="38" rx="26" ry="31" fill="#F0544F" stroke="#B71C1C" strokeWidth="3" />
    <ellipse cx="30" cy="25" rx="7" ry="11" transform="rotate(-20 30 25)" fill="rgba(255,255,255,0.45)" />
  </svg>
);

export const PawBadge: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <circle cx="6.5" cy="8.5" r="2.2" />
    <circle cx="11" cy="5.8" r="2.2" />
    <circle cx="15.8" cy="6.8" r="2.2" />
    <circle cx="18.8" cy="11" r="2.1" />
    <path d="M12.2 11.2 C8.5 11.2 6.8 14.3 7.5 17.1 C8 19.1 10.3 19.6 12.2 19.6 C14.2 19.6 16.4 19 16.9 17.1 C17.6 14.3 15.8 11.2 12.2 11.2 Z" />
  </svg>
);
