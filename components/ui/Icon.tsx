// The app's one icon component. Every icon on every screen goes through it, so
// the whole app has one icon family (Lucide, the maintained successor of
// Feather), one size scale and one line weight.
//
// Why not <Feather> directly: a font icon's line scales with its size, so an
// 11 px icon drew a hairline and a 28 px icon a thick line, and screens used 20
// different sizes. Feather also has no gym or food shapes, so a lightning bolt
// stood in for "diet" and an anchor for "strength".
//
// - Sizes snap to ICON_SCALE in lib/iconScale.ts (an odd 13 becomes 14). Pass `exact` for a size
//   computed from a parent box.
// - The line is 1.25 px on small icons and grows to 2 px at 24 px and up.
// - Names are Feather's names (Lucide keeps them) plus the gym and food ones.
//   To add an icon: import it below and add it to ICONS.
// - Brand logos are not in Lucide. They stay on their own sets: Feather here
//   (Instagram, YouTube) and the Apple logo on the sign-in screen.
import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { iconStrokePx, snapIconSize } from '@/lib/iconScale';
import IActivity from 'lucide-react-native/icons/activity';
import IAlertCircle from 'lucide-react-native/icons/alert-circle';
import IAlertTriangle from 'lucide-react-native/icons/alert-triangle';
import IAnchor from 'lucide-react-native/icons/anchor';
import IApple from 'lucide-react-native/icons/apple';
import IArrowDown from 'lucide-react-native/icons/arrow-down';
import IArrowDownRight from 'lucide-react-native/icons/arrow-down-right';
import IArrowLeft from 'lucide-react-native/icons/arrow-left';
import IArrowRight from 'lucide-react-native/icons/arrow-right';
import IArrowUp from 'lucide-react-native/icons/arrow-up';
import IArrowUpRight from 'lucide-react-native/icons/arrow-up-right';
import IAward from 'lucide-react-native/icons/award';
import IBarChart2 from 'lucide-react-native/icons/bar-chart-2';
import IBatteryCharging from 'lucide-react-native/icons/battery-charging';
import IBell from 'lucide-react-native/icons/bell';
import IBellOff from 'lucide-react-native/icons/bell-off';
import IBicepsFlexed from 'lucide-react-native/icons/biceps-flexed';
import IBike from 'lucide-react-native/icons/bike';
import IBookOpen from 'lucide-react-native/icons/book-open';
import IBookmark from 'lucide-react-native/icons/bookmark';
import IBox from 'lucide-react-native/icons/box';
import ICalendar from 'lucide-react-native/icons/calendar';
import ICamera from 'lucide-react-native/icons/camera';
import ICameraOff from 'lucide-react-native/icons/camera-off';
import ICheck from 'lucide-react-native/icons/check';
import ICheckCircle from 'lucide-react-native/icons/check-circle';
import ICheckSquare from 'lucide-react-native/icons/check-square';
import IChevronDown from 'lucide-react-native/icons/chevron-down';
import IChevronLeft from 'lucide-react-native/icons/chevron-left';
import IChevronRight from 'lucide-react-native/icons/chevron-right';
import IChevronUp from 'lucide-react-native/icons/chevron-up';
import IChevronsDown from 'lucide-react-native/icons/chevrons-down';
import IChevronsUp from 'lucide-react-native/icons/chevrons-up';
import ICircle from 'lucide-react-native/icons/circle';
import IClipboard from 'lucide-react-native/icons/clipboard';
import IClock from 'lucide-react-native/icons/clock';
import ICloudOff from 'lucide-react-native/icons/cloud-off';
import ICoffee from 'lucide-react-native/icons/coffee';
import ICompass from 'lucide-react-native/icons/compass';
import ICopy from 'lucide-react-native/icons/copy';
import ICornerDownLeft from 'lucide-react-native/icons/corner-down-left';
import ICornerDownRight from 'lucide-react-native/icons/corner-down-right';
import ICrosshair from 'lucide-react-native/icons/crosshair';
import IDatabase from 'lucide-react-native/icons/database';
import IDownloadCloud from 'lucide-react-native/icons/download-cloud';
import IDumbbell from 'lucide-react-native/icons/dumbbell';
import IEdit from 'lucide-react-native/icons/edit';
import IEdit2 from 'lucide-react-native/icons/edit-2';
import IEdit3 from 'lucide-react-native/icons/edit-3';
import IExternalLink from 'lucide-react-native/icons/external-link';
import IEye from 'lucide-react-native/icons/eye';
import IEyeOff from 'lucide-react-native/icons/eye-off';
import IFastForward from 'lucide-react-native/icons/fast-forward';
import IFileText from 'lucide-react-native/icons/file-text';
import IFilm from 'lucide-react-native/icons/film';
import IFilter from 'lucide-react-native/icons/filter';
import IFlag from 'lucide-react-native/icons/flag';
import IFlame from 'lucide-react-native/icons/flame';
import IFootprints from 'lucide-react-native/icons/footprints';
import IGift from 'lucide-react-native/icons/gift';
import IGitBranch from 'lucide-react-native/icons/git-branch';
import IGrid from 'lucide-react-native/icons/grid';
import IHandHelping from 'lucide-react-native/icons/hand-helping';
import IHash from 'lucide-react-native/icons/hash';
import IHeadphones from 'lucide-react-native/icons/headphones';
import IHeart from 'lucide-react-native/icons/heart';
import IHeartPulse from 'lucide-react-native/icons/heart-pulse';
import IHelpCircle from 'lucide-react-native/icons/help-circle';
import IHome from 'lucide-react-native/icons/home';
import IHourglass from 'lucide-react-native/icons/hourglass';
import IHouse from 'lucide-react-native/icons/house';
import IImage from 'lucide-react-native/icons/image';
import IInbox from 'lucide-react-native/icons/inbox';
import IInfo from 'lucide-react-native/icons/info';
import IKey from 'lucide-react-native/icons/key';
import ILayers from 'lucide-react-native/icons/layers';
import ILink from 'lucide-react-native/icons/link';
import ILink2 from 'lucide-react-native/icons/link-2';
import IList from 'lucide-react-native/icons/list';
import ILock from 'lucide-react-native/icons/lock';
import ILogOut from 'lucide-react-native/icons/log-out';
import IMail from 'lucide-react-native/icons/mail';
import IMapPin from 'lucide-react-native/icons/map-pin';
import IMaximize2 from 'lucide-react-native/icons/maximize-2';
import IMenu from 'lucide-react-native/icons/menu';
import IPanelLeft from 'lucide-react-native/icons/panel-left';
import IMessageCircle from 'lucide-react-native/icons/message-circle';
import IMessageSquare from 'lucide-react-native/icons/message-square';
import IMic from 'lucide-react-native/icons/mic';
import IMinimize2 from 'lucide-react-native/icons/minimize-2';
import IMinus from 'lucide-react-native/icons/minus';
import IMoon from 'lucide-react-native/icons/moon';
import IMoreHorizontal from 'lucide-react-native/icons/more-horizontal';
import IMoreVertical from 'lucide-react-native/icons/more-vertical';
import IMusic from 'lucide-react-native/icons/music';
import INavigation from 'lucide-react-native/icons/navigation';
import IPaperclip from 'lucide-react-native/icons/paperclip';
import IPause from 'lucide-react-native/icons/pause';
import IPercent from 'lucide-react-native/icons/percent';
import IPieChart from 'lucide-react-native/icons/pie-chart';
import IPlay from 'lucide-react-native/icons/play';
import IPlayCircle from 'lucide-react-native/icons/play-circle';
import IPlus from 'lucide-react-native/icons/plus';
import IPlusCircle from 'lucide-react-native/icons/plus-circle';
import IRefreshCcw from 'lucide-react-native/icons/refresh-ccw';
import IRefreshCw from 'lucide-react-native/icons/refresh-cw';
import IRepeat from 'lucide-react-native/icons/repeat';
import IRuler from 'lucide-react-native/icons/ruler';
import IRotateCcw from 'lucide-react-native/icons/rotate-ccw';
import IRotateCw from 'lucide-react-native/icons/rotate-cw';
import IRoute from 'lucide-react-native/icons/route';
import ISave from 'lucide-react-native/icons/save';
import ISearch from 'lucide-react-native/icons/search';
import ISend from 'lucide-react-native/icons/send';
import ISettings from 'lucide-react-native/icons/settings';
import IShare from 'lucide-react-native/icons/share';
import IShield from 'lucide-react-native/icons/shield';
import IShoppingBag from 'lucide-react-native/icons/shopping-bag';
import IShuffle from 'lucide-react-native/icons/shuffle';
import ISkipBack from 'lucide-react-native/icons/skip-back';
import ISkipForward from 'lucide-react-native/icons/skip-forward';
import ISliders from 'lucide-react-native/icons/sliders';
import ISmartphone from 'lucide-react-native/icons/smartphone';
import ISquare from 'lucide-react-native/icons/square';
import IStar from 'lucide-react-native/icons/star';
import ISun from 'lucide-react-native/icons/sun';
import ISunrise from 'lucide-react-native/icons/sunrise';
import ISunset from 'lucide-react-native/icons/sunset';
import ITarget from 'lucide-react-native/icons/target';
import IThumbsDown from 'lucide-react-native/icons/thumbs-down';
import IThumbsUp from 'lucide-react-native/icons/thumbs-up';
import ISwitchCamera from 'lucide-react-native/icons/switch-camera';
import ITimer from 'lucide-react-native/icons/timer';
import ITrash from 'lucide-react-native/icons/trash';
import ITrash2 from 'lucide-react-native/icons/trash-2';
import ITrendingDown from 'lucide-react-native/icons/trending-down';
import ITrendingUp from 'lucide-react-native/icons/trending-up';
import ITrophy from 'lucide-react-native/icons/trophy';
import IUpload from 'lucide-react-native/icons/upload';
import IUser from 'lucide-react-native/icons/user';
import IUsers from 'lucide-react-native/icons/users';
import IUtensils from 'lucide-react-native/icons/utensils';
import IVolume2 from 'lucide-react-native/icons/volume-2';
import IVolumeX from 'lucide-react-native/icons/volume-x';
import IWatch from 'lucide-react-native/icons/watch';
import IChevronsLeftRight from 'lucide-react-native/icons/chevrons-left-right';
import ICloud from 'lucide-react-native/icons/cloud';
import IMove from 'lucide-react-native/icons/move';
import IWeight from 'lucide-react-native/icons/weight';
import IWifiOff from 'lucide-react-native/icons/wifi-off';
import IWind from 'lucide-react-native/icons/wind';
import IWrench from 'lucide-react-native/icons/wrench';
import IX from 'lucide-react-native/icons/x';
import IXCircle from 'lucide-react-native/icons/x-circle';
import IZap from 'lucide-react-native/icons/zap';
import IZapOff from 'lucide-react-native/icons/zap-off';

const ICONS = {
  'activity': IActivity,
  'move': IMove,
  'cloud': ICloud,
  'chevrons-left-right': IChevronsLeftRight,
  'alert-circle': IAlertCircle,
  'alert-triangle': IAlertTriangle,
  'anchor': IAnchor,
  'apple': IApple,
  'arrow-down': IArrowDown,
  'arrow-down-right': IArrowDownRight,
  'arrow-left': IArrowLeft,
  'arrow-right': IArrowRight,
  'arrow-up': IArrowUp,
  'arrow-up-right': IArrowUpRight,
  'award': IAward,
  'bar-chart-2': IBarChart2,
  'battery-charging': IBatteryCharging,
  'bell': IBell,
  'bell-off': IBellOff,
  'biceps-flexed': IBicepsFlexed,
  'bike': IBike,
  'book-open': IBookOpen,
  'bookmark': IBookmark,
  'box': IBox,
  'calendar': ICalendar,
  'camera': ICamera,
  'camera-off': ICameraOff,
  'check': ICheck,
  'check-circle': ICheckCircle,
  'check-square': ICheckSquare,
  'chevron-down': IChevronDown,
  'chevron-left': IChevronLeft,
  'chevron-right': IChevronRight,
  'chevron-up': IChevronUp,
  'chevrons-down': IChevronsDown,
  'chevrons-up': IChevronsUp,
  'circle': ICircle,
  'clipboard': IClipboard,
  'clock': IClock,
  'cloud-off': ICloudOff,
  'coffee': ICoffee,
  'compass': ICompass,
  'copy': ICopy,
  'corner-down-left': ICornerDownLeft,
  'corner-down-right': ICornerDownRight,
  'crosshair': ICrosshair,
  'database': IDatabase,
  'download-cloud': IDownloadCloud,
  'dumbbell': IDumbbell,
  'edit': IEdit,
  'edit-2': IEdit2,
  'edit-3': IEdit3,
  'external-link': IExternalLink,
  'eye': IEye,
  'eye-off': IEyeOff,
  'fast-forward': IFastForward,
  'file-text': IFileText,
  'film': IFilm,
  'filter': IFilter,
  'flag': IFlag,
  'flame': IFlame,
  'footprints': IFootprints,
  'gift': IGift,
  'git-branch': IGitBranch,
  'grid': IGrid,
  'hand-helping': IHandHelping,
  'hash': IHash,
  'headphones': IHeadphones,
  'heart': IHeart,
  'heart-pulse': IHeartPulse,
  'help-circle': IHelpCircle,
  'home': IHome,
  'hourglass': IHourglass,
  'house': IHouse,
  'image': IImage,
  'inbox': IInbox,
  'info': IInfo,
  'key': IKey,
  'layers': ILayers,
  'link': ILink,
  'link-2': ILink2,
  'list': IList,
  'lock': ILock,
  'log-out': ILogOut,
  'mail': IMail,
  'map-pin': IMapPin,
  'maximize-2': IMaximize2,
  'menu': IMenu,
  'panel-left': IPanelLeft,
  'message-circle': IMessageCircle,
  'message-square': IMessageSquare,
  'mic': IMic,
  'minimize-2': IMinimize2,
  'minus': IMinus,
  'moon': IMoon,
  'more-horizontal': IMoreHorizontal,
  'more-vertical': IMoreVertical,
  'music': IMusic,
  'navigation': INavigation,
  'paperclip': IPaperclip,
  'pause': IPause,
  'percent': IPercent,
  'pie-chart': IPieChart,
  'play': IPlay,
  'play-circle': IPlayCircle,
  'plus': IPlus,
  'plus-circle': IPlusCircle,
  'refresh-ccw': IRefreshCcw,
  'refresh-cw': IRefreshCw,
  'repeat': IRepeat,
  'ruler': IRuler,
  'rotate-ccw': IRotateCcw,
  'rotate-cw': IRotateCw,
  'route': IRoute,
  'save': ISave,
  'search': ISearch,
  'send': ISend,
  'settings': ISettings,
  'share': IShare,
  'shield': IShield,
  'shopping-bag': IShoppingBag,
  'shuffle': IShuffle,
  'skip-back': ISkipBack,
  'skip-forward': ISkipForward,
  'sliders': ISliders,
  'smartphone': ISmartphone,
  'square': ISquare,
  'star': IStar,
  'sun': ISun,
  'sunrise': ISunrise,
  'sunset': ISunset,
  'target': ITarget,
  'thumbs-down': IThumbsDown,
  'thumbs-up': IThumbsUp,
  'switch-camera': ISwitchCamera,
  'timer': ITimer,
  'trash': ITrash,
  'trash-2': ITrash2,
  'trending-down': ITrendingDown,
  'trending-up': ITrendingUp,
  'trophy': ITrophy,
  'upload': IUpload,
  'user': IUser,
  'users': IUsers,
  'utensils': IUtensils,
  'volume-2': IVolume2,
  'volume-x': IVolumeX,
  'watch': IWatch,
  'weight': IWeight,
  'wifi-off': IWifiOff,
  'wind': IWind,
  'wrench': IWrench,
  'x': IX,
  'x-circle': IXCircle,
  'zap': IZap,
  'zap-off': IZapOff,
  tool: IWrench,
} as const;

export type IconName = keyof typeof ICONS;

const BRAND_NAMES = ['instagram', 'youtube'] as const;
export type BrandIconName = (typeof BRAND_NAMES)[number];
/** Any name an option list may carry: a UI icon or one of the two brand logos. */
export type AnyIconName = IconName | BrandIconName;

export function isIconName(name: string): name is IconName {
  return Object.prototype.hasOwnProperty.call(ICONS, name);
}

interface IconProps {
  name: AnyIconName;
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
  /** Keep the size as given (a size computed from a parent box). */
  exact?: boolean;
  /** Fill the shape with the colour too (a solid play mark). Outline by default. */
  filled?: boolean;
}

export function Icon({ name, size = 16, color, style, exact, filled }: IconProps) {
  const px = exact ? size : snapIconSize(size);
  if (!isIconName(name)) {
    // A brand logo. An unknown name draws nothing instead of crashing.
    if (!(BRAND_NAMES as readonly string[]).includes(name)) return null;
    return <Feather name={name as BrandIconName} size={px} color={color} style={style as any} />;
  }
  const Glyph = ICONS[name];
  // Lucide's strokeWidth is in its 24-unit grid; convert from screen px.
  const strokeWidth = (iconStrokePx(px) * 24) / px;
  return <Glyph size={px} color={color} strokeWidth={strokeWidth} fill={filled ? color : 'none'} style={style} />;
}
