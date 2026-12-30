import { memo, useId } from 'react'
import {
  Asterisk,
  AtSign,
  BookOpen,
  Box,
  Braces,
  ChartCandlestick,
  Cloud,
  CodeXml,
  Compass,
  GitBranch,
  Hash,
  Hexagon,
  Lightbulb,
  MessageCircle,
  Moon,
  Orbit,
  Paperclip,
  Rocket,
  Send,
  Sparkle,
  Sparkles,
  Star,
  Terminal,
  TrendingUp,
  Zap,
  type LucideIcon,
} from 'lucide-react'

// Tile once in SVG. Keep the illustration still and independent of the editor's keystrokes.
const marks: [LucideIcon, number, number, number, number][] = [
  [Orbit, 16, 15, 25, -18],
  [Sparkle, 68, 8, 12, 8],
  [Terminal, 100, 31, 17, 18],
  [Moon, 145, 14, 16, -10],
  [Cloud, 195, 32, 24, -25],
  [Asterisk, 249, 18, 13, 7],
  [Braces, 288, 32, 15, -24],
  [Paperclip, 336, 11, 18, 14],
  [Box, 392, 29, 19, -15],
  [Hash, 7, 65, 15, -16],
  [MessageCircle, 56, 48, 24, 19],
  [Zap, 133, 64, 24, -20],
  [Hexagon, 172, 52, 10, 0],
  [CodeXml, 226, 77, 18, -29],
  [Star, 269, 63, 14, -15],
  [GitBranch, 311, 83, 22, 32],
  [Send, 364, 61, 26, 11],
  [Sparkle, 397, 88, 11, 0],
  [Rocket, 24, 103, 23, 16],
  [Asterisk, 77, 89, 14, 28],
  [Sparkles, 99, 112, 25, 14],
  [BookOpen, 165, 106, 25, 22],
  [Lightbulb, 204, 121, 16, -24],
  [Orbit, 263, 113, 25, 7],
  [TrendingUp, 347, 124, 21, -14],
  [Cloud, 386, 142, 22, -21],
  [Sparkle, 6, 161, 13, 6],
  [Box, 55, 147, 25, 16],
  [Braces, 97, 171, 18, -30],
  [Moon, 131, 147, 16, 9],
  [MessageCircle, 187, 174, 18, -20],
  [Compass, 223, 157, 14, 19],
  [Hash, 263, 179, 17, 4],
  [Sparkles, 310, 151, 26, -16],
  [Hexagon, 354, 184, 13, -11],
  [AtSign, 15, 208, 18, 30],
  [Paperclip, 68, 200, 15, -16],
  [Send, 122, 199, 23, 18],
  [Star, 171, 218, 12, -18],
  [Terminal, 213, 213, 27, -23],
  [ChartCandlestick, 286, 208, 20, 11],
  [Orbit, 320, 224, 26, -21],
  [Asterisk, 387, 214, 14, 22],
  [BookOpen, 36, 252, 24, -27],
  [CodeXml, 83, 241, 15, 12],
  [Lightbulb, 130, 265, 15, 28],
  [GitBranch, 167, 260, 19, -25],
  [Sparkle, 216, 268, 15, 11],
  [Rocket, 253, 245, 20, -7],
  [Cloud, 291, 278, 19, 20],
  [Zap, 365, 252, 24, -13],
  [Hexagon, 401, 273, 12, 30],
  [TrendingUp, 5, 290, 17, -19],
  [Sparkles, 80, 289, 15, 15],
  [Sparkle, 345, 290, 13, -20],
  [Asterisk, 151, 304, 10, 15],
  [Moon, 235, 298, 12, 24],
]

export const WelcomePattern = memo(function WelcomePattern() {
  const tile = useId()
  return (
    <svg className="welcomePattern" aria-hidden="true" focusable="false" width="100%" height="100%">
      <defs>
        <pattern
          id={tile}
          width="428"
          height="324"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-8)"
        >
          {marks.map(([Icon, x, y, size, rotation], index) => (
            <g
              key={index}
              transform={`translate(${x} ${y}) rotate(${rotation} ${size / 2} ${size / 2})`}
              opacity={0.5 + (index % 5) * 0.12}
            >
              <Icon style={{ width: size, height: size, strokeWidth: 1.45 }} />
            </g>
          ))}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${tile})`} />
    </svg>
  )
})
