"""
Sky presets for skygen.py. Colours are '#rrggbb' sRGB. Directions use the game's convention
(environments.ts): (elevation, azimuth) in degrees, azimuth 0 = +X, 90 = +Z.

Families:
  bryce     - Bryce-style "photographic" skies: saturated gradients, cloud banks, hazy horizons,
              sun glow, mountain silhouettes, reflective infinite planes.
  wire      - retro sci-fi wireframe skies: neon grid floors, wireframe planets and rings, stars.
  gradient  - flat colour-gradient catalogue backgrounds, no clouds or simple flat ones.

meta = the game lighting that goes with the sky (environments.ts fields): sun (elevation,
azimuth), sunColor, skyAmbient, groundAmbient, shadowColor, shadows, night. The fog / horizon
colour and zenith colour are measured from the rendered faces.
"""

DAYLIGHT = {'sunColor': '#c7c7c2', 'skyAmbient': '#999a9e', 'groundAmbient': '#757573', 'shadowColor': '#b3b3b8'}

SKIES = [
    # ---------------------------------------------------------------------------------------- debug
    {
        'id': 'debug', 'name': 'Face check', 'family': 'debug', 'debug': True, 'samples': 8,
        'meta': {'sun': (40, 23)},
        'world': {'gradient': [(0, '#808080'), (1, '#808080')]},
    },

    # ---------------------------------------------------------------------------------------- bryce
    {
        'id': 'bryce-noon', 'name': 'Bryce Noon', 'family': 'bryce', 'samples': 48, 'denoise': True,
        'meta': {'sun': (62, 35), **DAYLIGHT, 'sunColor': '#cdcdc6', 'skyAmbient': '#9a9ca4'},
        'world': {
            'gradient': [(0, '#e4f0f8'), (0.08, '#b9dcf4'), (0.35, '#6aa8ea'), (0.7, '#2f6fd4'), (1, '#1a4bb4')],
            'gamma': 0.55,
            'haze': {'color': '#f4f6f6', 'amount': 0.55, 'falloff': 14.0, 'side': 0.2},
            'sun': {'size': 1.3, 'color': '#fffbe8', 'strength': 3.0, 'glow': (0.9, 0.35, 0.12), 'glowColor': '#fff6d8'},
            'clouds': [
                {'scale': 1.2, 'threshold': 0.52, 'soft': 0.16, 'lit': '#ffffff', 'shade': '#9aa8c4', 'seed': 2.0,
                 'stretch': (1.0, 1.0), 'silver': 0.6, 'edgeGain': 7.0, 'coreDark': 0.45, 'fadeHi': 0.15},
                {'scale': 0.9, 'threshold': 0.55, 'soft': 0.25, 'lit': '#f6f8ff', 'shade': '#c8d6f0', 'seed': 9.0,
                 'stretch': (0.25, 2.5), 'detail': 4.0, 'distortion': 0.4, 'opacity': 0.45, 'bias': 0.25, 'rot': 30},
            ],
        },
        'ground': {'kind': 'plane', 'color': '#b8ad96', 'rough': 0.1, 'spec': 0.6, 'mottle': 0.25, 'mottleScale': 0.01, 'fog': 900.0},
        'lights': [{'strength': 3.0, 'color': '#fffaf0', 'angle': 1.0}],
    },
    {
        'id': 'bryce-golden', 'name': 'Golden Afternoon', 'family': 'bryce', 'samples': 48, 'denoise': True,
        'meta': {'sun': (22, -35), 'sunColor': '#d2c3a0', 'skyAmbient': '#9a968f', 'groundAmbient': '#73695e', 'shadowColor': '#ae9f98'},
        'world': {
            'gradient': [(0, '#f6dca6'), (0.07, '#e9d2a8'), (0.3, '#9dbad8'), (0.7, '#4f7fc0'), (1, '#2f5aa4')],
            'gamma': 0.6,
            'haze': {'color': '#ffcf8a', 'amount': 0.85, 'falloff': 10.0, 'side': 0.7},
            'sun': {'size': 1.6, 'color': '#fff2c8', 'strength': 3.0, 'glow': (1.2, 0.6, 0.25), 'glowColor': '#ffd690'},
            'clouds': [
                {'scale': 1.6, 'threshold': 0.57, 'soft': 0.12, 'lit': '#fff0cf', 'shade': '#a08ea0', 'seed': 5.0,
                 'silver': 1.0, 'silverColor': '#ffd890', 'edgeGain': 8.0, 'coreDark': 0.5, 'far': '#f0d8b0'},
            ],
        },
        'mountains': {'color': '#8a6f58', 'color2': '#a0886a', 'height': 520.0, 'radius': (2500.0, 7500.0), 'fog': 4200.0,
                      'haze': '#e8d4b0', 'gaps': 0.3, 'seed': (3.0, 8.0, 0.0)},
        'ground': {'kind': 'plane', 'color': '#a88a5e', 'rough': 0.25, 'spec': 0.5, 'mottle': 0.35, 'fog': 1000.0, 'haze': '#efd8ae'},
        'lights': [{'strength': 3.2, 'color': '#ffe2b0', 'angle': 1.5}],
    },
    {
        'id': 'bryce-sunset', 'name': 'Sunset Water', 'family': 'bryce', 'samples': 64, 'denoise': True,
        'meta': {'sun': (3, 160), 'sunColor': '#d6a07a', 'skyAmbient': '#8e7a8a', 'groundAmbient': '#665a5c', 'shadowColor': '#a5909f'},
        'world': {
            'gradient': [(0, '#ffb45a'), (0.05, '#f58a4a'), (0.18, '#d0607a'), (0.45, '#6a3f86'), (0.8, '#26265e'), (1, '#161a44')],
            'gamma': 0.55,
            'below': '#4a2a40',
            'haze': {'color': '#ffc070', 'amount': 1.0, 'falloff': 12.0, 'side': 0.85},
            'sun': {'size': 2.2, 'color': '#ffe0a0', 'strength': 2.2, 'glow': (1.4, 0.9, 0.45), 'glowColor': '#ff9a50'},
            'clouds': [
                {'scale': 1.0, 'threshold': 0.56, 'soft': 0.2, 'lit': '#ffb070', 'shade': '#6a3050', 'seed': 4.0,
                 'stretch': (0.4, 1.6), 'detail': 6.0, 'distortion': 0.5, 'rot': 70, 'silver': 1.6, 'silverColor': '#ffc080',
                 'edgeGain': 6.0, 'bias': 0.12, 'far': '#ff9a60', 'opacity': 0.9},
                {'scale': 2.2, 'threshold': 0.6, 'soft': 0.1, 'lit': '#ffc890', 'shade': '#5a2848', 'seed': 44.0,
                 'silver': 2.0, 'silverColor': '#ffb060', 'edgeGain': 8.0, 'far': '#ffa060', 'fadeHi': 0.05, 'bias': 0.06},
            ],
        },
        'ground': {'kind': 'water', 'color': '#1a1a2a', 'rough': 0.03, 'spec': 0.8, 'waves': 0.18, 'waveScale': 0.3, 'fog': 2500.0, 'fogStart': 150.0},
        'mountains': {'color': '#2a1830', 'height': 380.0, 'radius': (4000.0, 9000.0), 'fog': 7000.0, 'haze': '#e88a6a',
                      'gaps': 0.05, 'seed': (21.0, 2.0, 0.0), 'rough': 0.9},
        'lights': [{'strength': 2.5, 'color': '#ffb070', 'angle': 2.0}],
    },
    {
        'id': 'bryce-dusk', 'name': 'Purple Dusk', 'family': 'bryce', 'samples': 64, 'denoise': True,
        'meta': {'sun': (12, 200), 'sunColor': '#9a86a8', 'skyAmbient': '#6e6684', 'groundAmbient': '#4a4458', 'shadowColor': '#958aa8'},
        'world': {
            'gradient': [(0, '#f2a272'), (0.05, '#d97e88'), (0.16, '#a45e9c'), (0.4, '#5a3e8e'), (0.75, '#2a2260'), (1, '#140f36')],
            'gamma': 0.5,
            'below': '#2a1a3a',
            'haze': {'color': '#ffb070', 'amount': 0.9, 'falloff': 18.0, 'side': 0.9},
            'stars': {'amount': 0.6, 'lo': 0.25, 'hi': 0.75, 'layers': [(200, 0.02, 0.15, 0.7), (80, 0.06, 0.08, 1.2)]},
            'moons': [{'el': 30, 'az': 20, 'size': 2.0, 'color': '#fff4e8', 'strength': 1.1, 'glow': (0.25, 0.1, 0.0), 'glowColor': '#e0c8ff',
                       'texture': {'dark': '#b8aab8', 'light': '#fff6ee', 'scale': 50.0}}],
            'clouds': [
                {'scale': 1.3, 'threshold': 0.62, 'soft': 0.1, 'lit': '#ff9a7a', 'shade': '#3a2650', 'seed': 13.0,
                 'stretch': (0.7, 1.3), 'rot': 110, 'silver': 0.8, 'silverColor': '#ffa070', 'far': '#e08a8a', 'opacity': 0.85},
            ],
        },
        'mountains': {'color': '#1e1430', 'height': 700.0, 'radius': (3000.0, 8000.0), 'fog': 9000.0, 'haze': '#a0608a',
                      'gaps': 0.2, 'seed': (7.0, 13.0, 0.0)},
        'ground': {'kind': 'plane', 'color': '#2a2236', 'rough': 0.08, 'spec': 0.7, 'fog': 1800.0, 'haze': '#b07088'},
        'lights': [{'strength': 0.8, 'color': '#d0a0ff', 'angle': 3.0, 'dir': (12, 200)}],
    },
    {
        'id': 'bryce-night', 'name': 'Starry Night', 'family': 'bryce', 'samples': 64, 'denoise': False,
        'meta': {'sun': (38, 120), 'sunColor': '#424a66', 'skyAmbient': '#40465c', 'groundAmbient': '#282833', 'shadowColor': '#8c8caa', 'night': True},
        'world': {
            'gradient': [(0, '#30487a'), (0.08, '#1c2c56'), (0.35, '#0e1838'), (1, '#040814')],
            'gamma': 0.55,
            'below': '#060a16',
            'stars': {'amount': 1.0, 'lo': 0.0, 'hi': 0.2},
            'nebula': {'a': '#203070', 'b': '#402060', 'amount': 0.12, 'scale': 1.3},
            'moons': [{'el': 38, 'az': 120, 'size': 3.0, 'color': '#f4f4ff', 'strength': 1.2, 'glow': (0.6, 0.25, 0.06), 'glowColor': '#a8c0ff',
                       'texture': {'dark': '#c4c8d4', 'light': '#f8f8ff', 'scale': 30.0}}],
            'clouds': [
                {'scale': 1.4, 'threshold': 0.6, 'soft': 0.14, 'lit': '#5a6c9c', 'shade': '#0e1430', 'seed': 52.0,
                 'stretch': (0.6, 1.4), 'silver': 0.9, 'silverColor': '#b0c4ff', 'edgeGain': 6.0, 'far': '#1c2c56', 'opacity': 0.9},
            ],
        },
        'mountains': {'color': '#06080f', 'height': 480.0, 'radius': (3000.0, 8000.0), 'fog': 16000.0, 'haze': '#22345e',
                      'gaps': 0.4, 'seed': (31.0, 5.0, 0.0), 'rough': 0.6},
        'ground': {'kind': 'plane', 'color': '#0a0e1a', 'rough': 0.02, 'spec': 0.9, 'fog': 2500.0, 'haze': '#2a3c66'},
        'lights': [{'strength': 0.6, 'color': '#a8b8ff', 'angle': 1.0}],
    },
    {
        'id': 'bryce-overcast', 'name': 'Overcast Hills', 'family': 'bryce', 'samples': 48, 'denoise': True,
        'meta': {'sun': (55, 40), 'sunColor': '#404042', 'skyAmbient': '#bdbdc2', 'groundAmbient': '#8f8f8f', 'shadowColor': '#c8c8cc', 'shadows': False},
        'world': {
            'gradient': [(0, '#d8dcde'), (0.3, '#b8bec6'), (1, '#8e96a2')],
            'gamma': 0.7,
            'sun': {'size': 3.0, 'color': '#e8e8e8', 'strength': 1.0, 'glow': (0.0, 0.25, 0.1), 'glowColor': '#e8e8f0'},
            'clouds': [
                {'scale': 1.0, 'threshold': 0.36, 'soft': 0.3, 'lit': '#e4e6ea', 'shade': '#7a808c', 'seed': 17.0,
                 'edgeGain': 4.0, 'coreDark': 0.6, 'coreDepth': 0.5, 'far': '#d0d4d8', 'fadeHi': 0.06},
                {'scale': 2.5, 'threshold': 0.5, 'soft': 0.25, 'lit': '#c8ccd2', 'shade': '#6a707c', 'seed': 3.0,
                 'edgeGain': 3.0, 'opacity': 0.5, 'far': '#d0d4d8'},
            ],
        },
        'mountains': {'color': '#4a5a44', 'color2': '#5a684e', 'height': 420.0, 'radius': (1500.0, 6000.0), 'fog': 3500.0,
                      'haze': '#ccd0d4', 'gaps': 0.5, 'seed': (40.0, 1.0, 0.0), 'freq': 1.0 / 1200.0, 'style': 'mesa', 'cap': 1.0},
        'ground': {'kind': 'plane', 'color': '#6e7a62', 'rough': 0.7, 'spec': 0.3, 'mottle': 0.4, 'fog': 700.0, 'haze': '#d0d4d6'},
        'lights': [{'strength': 0.8, 'color': '#f0f0f4', 'angle': 20.0}],
    },
    {
        'id': 'bryce-alien', 'name': 'Alien Mesa', 'family': 'bryce', 'samples': 48, 'denoise': True,
        'meta': {'sun': (34, 60), 'sunColor': '#cfc8b4', 'skyAmbient': '#8fa09e', 'groundAmbient': '#76665a', 'shadowColor': '#a9a7b8'},
        'world': {
            'gradient': [(0, '#f2dcae'), (0.06, '#d8d8b0'), (0.25, '#6ab8b4'), (0.6, '#1e7a8e'), (1, '#0c3c5e')],
            'gamma': 0.6,
            'haze': {'color': '#ffe0b0', 'amount': 0.7, 'falloff': 12.0, 'side': 0.5},
            'sun': {'size': 0.9, 'color': '#ffffff', 'strength': 3.0, 'glow': (1.4, 0.5, 0.15), 'glowColor': '#fff0d0'},
            'moons': [{'el': 18, 'az': 100, 'size': 0.9, 'color': '#ffe8e0', 'strength': 1.0, 'glow': (0.0, 0.0, 0.0),
                       'texture': {'dark': '#c09a8a', 'light': '#ffe8d8', 'scale': 70.0}}],
            'clouds': [
                {'scale': 0.8, 'threshold': 0.6, 'soft': 0.22, 'lit': '#fff4e0', 'shade': '#88a8a8', 'seed': 23.0,
                 'stretch': (0.3, 2.2), 'rot': 20, 'distortion': 0.6, 'detail': 5.0, 'opacity': 0.6, 'bias': 0.2},
            ],
        },
        'planets': [{'kind': 'solid', 'el': 24, 'az': -110, 'size': 9.0, 'open': 16, 'roll': 22,
                     'bands': [(0.3, '#c08a5a'), (0.45, '#e8c898'), (0.55, '#a86a48'), (0.7, '#f0dcb8')],
                     'ring': {'radius': (1.3, 2.2), 'bands': [(0, '#a89070'), (0.5, '#e8d8b8'), (1, '#b0a080')], 'opacity': 0.85}}],
        'mountains': {'color': '#a85a3a', 'color2': '#c8784a', 'height': 420.0, 'radius': (2000.0, 7000.0), 'fog': 5000.0,
                      'haze': '#e8d0a8', 'gaps': 0.15, 'seed': (50.0, 9.0, 0.0), 'style': 'mesa', 'cap': 0.5, 'freq': 1.0 / 1500.0},
        'ground': {'kind': 'plane', 'color': '#b87a50', 'rough': 0.35, 'spec': 0.4, 'mottle': 0.4, 'fog': 1200.0, 'haze': '#ecd6ae'},
        'lights': [{'strength': 3.2, 'color': '#fff4e0', 'angle': 0.8}],
    },
    {
        'id': 'bryce-checker', 'name': 'Checker Plain Morning', 'family': 'bryce', 'samples': 48, 'denoise': True,
        'meta': {'sun': (16, -70), 'sunColor': '#cbc3aa', 'skyAmbient': '#90949e', 'groundAmbient': '#6b6b6b', 'shadowColor': '#aaaaba'},
        'world': {
            'gradient': [(0, '#fbe6c8'), (0.06, '#f0dccb'), (0.25, '#b0c8e6'), (0.6, '#6c98d8'), (1, '#4472bc')],
            'gamma': 0.6,
            'haze': {'color': '#ffd8a8', 'amount': 0.9, 'falloff': 9.0, 'side': 0.8},
            'sun': {'size': 1.5, 'color': '#fff4d8', 'strength': 3.0, 'glow': (1.2, 0.5, 0.25), 'glowColor': '#ffe0a8'},
            'clouds': [
                {'scale': 1.2, 'threshold': 0.54, 'soft': 0.3, 'lit': '#fff8f0', 'shade': '#c0c4dc', 'seed': 31.0,
                 'stretch': (0.2, 3.0), 'rot': -20, 'detail': 5.0, 'distortion': 0.5, 'opacity': 0.75, 'bias': 0.2,
                 'silver': 0.6, 'silverColor': '#ffe0b0'},
            ],
        },
        'ground': {'kind': 'plane', 'color': '#e8e0d0', 'checker': ('#3a4a6a', 60.0), 'rough': 0.06, 'spec': 0.7, 'fog': 1300.0, 'haze': '#f6e2c8'},
        'lights': [{'strength': 3.0, 'color': '#fff0d8', 'angle': 1.0}],
    },

    # ---------------------------------------------------------------------------------------- wire
    {
        'id': 'wire-ice', 'name': 'Ice Planet Grid', 'family': 'wire', 'samples': 48, 'height': 20.0,
        'meta': {'sun': (30, 50), 'sunColor': '#b8c8d8', 'skyAmbient': '#7088a0', 'groundAmbient': '#4a5868', 'shadowColor': '#8aa0c0'},
        'world': {
            'gradient': [(0, '#1a3a6a'), (0.1, '#0e2448'), (0.4, '#06122a'), (1, '#02040c')],
            'gamma': 0.6,
            'below': '#04102a',
            'stars': {'amount': 1.0, 'lo': 0.0, 'hi': 0.15, 'cool': '#d8f0ff', 'warm': '#ffffff'},
            'nebula': {'a': '#1a4a8a', 'b': '#40a0c0', 'amount': 0.16, 'scale': 1.2},
            'horizonGlow': [{'color': '#60d8ff', 'amount': 0.55, 'falloff': 18.0, 'falloffBelow': 80.0}],
            'sun': {'size': 0.8, 'color': '#ffffff', 'strength': 3.0, 'glow': (1.0, 0.25, 0.04), 'glowColor': '#a0e0ff'},
        },
        'ground': {'kind': 'grid', 'color': '#04122a', 'line': '#7ae6ff', 'cell': 12.0, 'width': 0.14, 'glow': 0.4, 'fog': 3000.0, 'haze': '#3a8ec0'},
        'planets': [
            {'el': 26, 'az': -100, 'size': 13.0, 'color': '#c8f4ff', 'inner': '#0a2c50', 'rim': '#80d8ff', 'seg': 32, 'rings': 16,
             'open': 20, 'roll': -15, 'opacity': 0.75, 'halo': {'color': '#4ab8ff', 'amount': 0.45, 'falloff': 6.0},
             'ring': {'wire': True, 'radius': (1.35, 2.1), 'color': '#a8ecff', 'rings': 4, 'seg': 96, 'thickness': 0.008}},
            {'el': 48, 'az': 140, 'size': 3.0, 'color': '#ffffff', 'inner': '#1a3a60', 'rim': '#c0f0ff', 'seg': 16, 'rings': 8, 'tilt': (0, 30, 0),
             'halo': {'color': '#a0e0ff', 'amount': 0.3, 'falloff': 8.0}},
        ],
        'mountains': {'color': '#0a2a48', 'height': 420.0, 'radius': (3000.0, 7000.0), 'res': (360, 24), 'gaps': 0.15,
                      'seed': (60.0, 2.0, 0.0), 'emissive': True, 'wire': {'color': '#9ae8ff', 'strength': 1.3, 'thickness': 7.0, 'unsubdiv': 1}},
    },
    {
        'id': 'wire-police', 'name': 'Space Police Grid', 'family': 'wire', 'samples': 48, 'height': 20.0,
        'meta': {'sun': (36, -30), 'sunColor': '#c8c4b0', 'skyAmbient': '#6e6c64', 'groundAmbient': '#45443e', 'shadowColor': '#8c8a80'},
        'world': {
            'gradient': [(0, '#1e1a10'), (0.12, '#0c0a06'), (1, '#000000')],
            'gamma': 0.6,
            'below': '#000000',
            'stars': {'amount': 1.0, 'lo': 0.0, 'hi': 0.12, 'cool': '#ffffff', 'warm': '#fff0b0'},
            'horizonGlow': [{'color': '#ffc81a', 'amount': 0.5, 'falloff': 22.0, 'falloffBelow': 90.0}],
            'sun': {'size': 0.7, 'color': '#ffffff', 'strength': 3.0, 'glow': (1.0, 0.2, 0.03), 'glowColor': '#ffe080'},
        },
        'ground': {'kind': 'grid', 'color': '#050402', 'line': '#ffd21e', 'cell': 10.0, 'width': 0.16, 'glow': 0.35, 'fog': 2600.0, 'haze': '#a07a10'},
        'planets': [
            {'el': 20, 'az': 110, 'size': 15.0, 'color': '#ffd21e', 'inner': '#100c00', 'rim': '#ffb000', 'seg': 24, 'rings': 12,
             'open': 24, 'roll': 12, 'opacity': 0.88, 'halo': {'color': '#ffb000', 'amount': 0.35, 'falloff': 6.0},
             'ring': {'wire': True, 'radius': (1.4, 2.3), 'color': '#ffe060', 'rings': 3, 'seg': 64, 'thickness': 0.01}},
            {'el': 52, 'az': -80, 'size': 4.0, 'color': '#ff4a2a', 'inner': '#200400', 'rim': '#ff6a2a', 'seg': 12, 'rings': 6, 'tilt': (0, 20, 30),
             'halo': {'color': '#ff4020', 'amount': 0.3, 'falloff': 8.0}},
        ],
    },
    {
        'id': 'wire-classic', 'name': 'Classic Space Grid', 'family': 'wire', 'samples': 48, 'height': 20.0, 'denoise': True,
        'meta': {'sun': (42, 15), 'sunColor': '#d0ccc4', 'skyAmbient': '#70748a', 'groundAmbient': '#4a4c5a', 'shadowColor': '#8a8ca8'},
        'world': {
            'gradient': [(0, '#283e7a'), (0.1, '#152454'), (0.45, '#08102c'), (1, '#020410')],
            'gamma': 0.6,
            'below': '#0a1230',
            'stars': {'amount': 1.0, 'lo': 0.0, 'hi': 0.15},
            'nebula': {'a': '#5a2a80', 'b': '#2a4a9a', 'amount': 0.2, 'scale': 1.0},
            'horizonGlow': [{'color': '#6a80ff', 'amount': 0.4, 'falloff': 16.0, 'falloffBelow': 70.0}],
            'sun': {'size': 1.4, 'color': '#fff4e0', 'strength': 3.0, 'glow': (1.2, 0.45, 0.08), 'glowColor': '#ff9a50'},
        },
        'ground': {'kind': 'grid', 'rot': 25.0, 'color': '#0a1030', 'line': '#7a9aff', 'cell': 16.0, 'width': 0.18, 'glow': 0.3, 'fog': 2400.0, 'haze': '#3a50a8',
                   'lineStrength': 1.5},
        'planets': [
            {'kind': 'solid', 'el': 30, 'az': -60, 'size': 16.0, 'open': 14, 'roll': 20, 'swirl': 0.3, 'glowRim': '#6a90ff',
             'bands': [(0.3, '#6a7aa8'), (0.48, '#c8d4ec'), (0.6, '#8a98c0'), (0.75, '#e8eefc')],
             'ring': {'radius': (1.3, 2.4), 'bands': [(0, '#8a90b0'), (0.5, '#d8dcf0'), (1, '#9aa0c0')], 'opacity': 0.8}},
            {'el': 15, 'az': 150, 'size': 4.0, 'color': '#ff6a3a', 'inner': '#200a04', 'rim': '#ff8a50', 'seg': 16, 'rings': 8,
             'halo': {'color': '#ff6a30', 'amount': 0.35, 'falloff': 8.0}},
        ],
        'lights': [{'strength': 3.5, 'color': '#fff4e8', 'angle': 0.5}],
    },
    {
        'id': 'wire-phosphor', 'name': 'Phosphor Radar', 'family': 'wire', 'samples': 48, 'height': 20.0,
        'meta': {'sun': (45, 80), 'sunColor': '#b4c8b4', 'skyAmbient': '#5e7464', 'groundAmbient': '#3a4a3e', 'shadowColor': '#80a088'},
        'world': {
            'gradient': [(0, '#0a2a14'), (0.1, '#04140a'), (1, '#000300')],
            'gamma': 0.6,
            'below': '#000800',
            'stars': {'amount': 0.8, 'lo': 0.0, 'hi': 0.15, 'cool': '#b0ffc0', 'warm': '#e0ffe0'},
            'horizonGlow': [{'color': '#38ff70', 'amount': 0.45, 'falloff': 20.0, 'falloffBelow': 90.0}],
        },
        'ground': {'kind': 'grid', 'color': '#000a02', 'line': '#3aff6a', 'cell': 8.0, 'width': 0.1, 'glow': 0.45, 'fog': 2200.0, 'haze': '#1a8a3a'},
        'planets': [
            {'el': 35, 'az': 80, 'size': 11.0, 'color': '#60ff8a', 'inner': '#001a06', 'rim': '#3aff6a', 'seg': 20, 'rings': 10,
             'tilt': (30, 0, 15), 'opacity': 0.6, 'halo': {'color': '#2aff5a', 'amount': 0.4, 'falloff': 6.0}},
            {'el': 22, 'az': -150, 'size': 5.0, 'color': '#a0ffb8', 'inner': '#001404', 'rim': '#60ff8a', 'seg': 12, 'rings': 6, 'open': 30, 'roll': 40,
             'ring': {'wire': True, 'radius': (1.5, 2.2), 'color': '#60ff8a', 'rings': 2, 'seg': 48, 'thickness': 0.02}},
        ],
        'mountains': {'color': '#001404', 'height': 260.0, 'radius': (2500.0, 6000.0), 'res': (240, 16), 'gaps': 0.0,
                      'seed': (70.0, 4.0, 0.0), 'emissive': True, 'wire': {'color': '#3aff6a', 'strength': 1.0, 'thickness': 6.0, 'unsubdiv': 1}},
    },

    # ---------------------------------------------------------------------------------------- gradient
    {
        'id': 'grad-town', 'name': 'Town Blue', 'family': 'gradient', 'samples': 16, 'quality': 90,
        'meta': {'sun': (45, 30), **DAYLIGHT},
        'world': {
            'gradient': [(0, '#ffffff'), (0.1, '#d4ecfc'), (0.4, '#86c4f2'), (0.75, '#56a6ea'), (1, '#4ea2e8')],
            'gamma': 1.0, 'interp': 'EASE', 'below': '#e8f4fc',
            'flatClouds': [{'color': '#ffffff', 'shade': '#e2eef8', 'threshold': 0.57, 'scale': 0.55, 'seed': 3.0, 'stretch': (0.6, 1.3), 'bias': 0.2}],
        },
    },
    {
        'id': 'grad-harbour', 'name': 'Harbour Blue and Gold', 'family': 'gradient', 'samples': 16, 'quality': 90,
        'meta': {'sun': (35, -40), 'sunColor': '#cfc8b0', 'skyAmbient': '#959aa6', 'groundAmbient': '#76725e', 'shadowColor': '#aeacb8'},
        'world': {
            'gradient': [(0, '#fbf2c0'), (0.08, '#e8e2c0'), (0.35, '#5a7ec8'), (0.75, '#22409c'), (1, '#1e3a96')],
            'gamma': 1.0, 'interp': 'EASE', 'below': '#f0e8c0',
        },
    },
    {
        'id': 'grad-castle', 'name': 'Castle Dusk', 'family': 'gradient', 'samples': 16, 'quality': 90,
        'meta': {'sun': (8, 170), 'sunColor': '#c89a7a', 'skyAmbient': '#86708a', 'groundAmbient': '#5a4a54', 'shadowColor': '#9e8aa0'},
        'world': {
            'gradient': [(0, '#ffa040'), (0.06, '#f07848'), (0.22, '#b0487a'), (0.5, '#562a78'), (0.8, '#2a164e'), (1, '#26144a')],
            'gamma': 1.0, 'interp': 'EASE', 'below': '#3a1a3a',
            'moons': [{'el': 40, 'az': -20, 'size': 3.0, 'color': '#fff0c8', 'strength': 1.0, 'glow': (0.0, 0.25, 0.05), 'glowColor': '#ffd0a0'}],
            'flatClouds': [{'color': '#3a1a4a', 'threshold': 0.64, 'scale': 0.6, 'seed': 8.0, 'stretch': (0.55, 1.4), 'fadeLo': 0.0, 'fadeHi': 0.06, 'bias': 0.15}],
        },
    },
    {
        'id': 'grad-forest', 'name': 'Forest Fog', 'family': 'gradient', 'samples': 16, 'quality': 90,
        'meta': {'sun': (40, 60), 'sunColor': '#a8b4a6', 'skyAmbient': '#8a9e96', 'groundAmbient': '#5e6c62', 'shadowColor': '#a0b0aa', 'shadows': False},
        'world': {
            'gradient': [(0, '#b4d8cc'), (0.08, '#7ab4a6'), (0.35, '#2e6e64'), (0.75, '#103226'), (1, '#0e2e22')],
            'gamma': 1.0, 'interp': 'EASE', 'below': '#a0c8bc',
        },
    },
    {
        'id': 'grad-dawn', 'name': 'Pink Dawn', 'family': 'gradient', 'samples': 16, 'quality': 90,
        'meta': {'sun': (12, -80), 'sunColor': '#d4bcae', 'skyAmbient': '#9e96a6', 'groundAmbient': '#72686c', 'shadowColor': '#b0a4b4'},
        'world': {
            'gradient': [(0, '#ffdcc0'), (0.08, '#f8c4c4'), (0.35, '#c8a4dc'), (0.75, '#8086cc'), (1, '#7c82ca')],
            'gamma': 1.0, 'interp': 'EASE', 'below': '#f8d8c8',
            'flatClouds': [{'color': '#fff0ec', 'threshold': 0.6, 'scale': 0.45, 'seed': 12.0, 'stretch': (0.45, 1.6), 'opacity': 0.9, 'bias': 0.2}],
        },
    },
    {
        'id': 'grad-night', 'name': 'Night Castle', 'family': 'gradient', 'samples': 32, 'quality': 90,
        'meta': {'sun': (45, 140), 'sunColor': '#464e6a', 'skyAmbient': '#40465e', 'groundAmbient': '#282a36', 'shadowColor': '#8c8cac', 'night': True},
        'world': {
            'gradient': [(0, '#3a4a8a'), (0.12, '#1e2a64'), (0.45, '#0e143c'), (0.8, '#080c28'), (1, '#070b26')],
            'gamma': 1.0, 'interp': 'EASE', 'below': '#141a40',
            'stars': {'amount': 0.9, 'lo': 0.05, 'hi': 0.3, 'layers': [(60, 0.1, 0.07, 1.4), (150, 0.03, 0.12, 0.8)]},
            'moons': [{'el': 45, 'az': 140, 'size': 3.4, 'color': '#fff8d8', 'strength': 1.0, 'glow': (0.0, 0.2, 0.05), 'glowColor': '#a0b0ff'}],
        },
    },
]
