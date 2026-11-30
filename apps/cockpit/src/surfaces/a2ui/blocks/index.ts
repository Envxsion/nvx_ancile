/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: the registry
 *  Ref      |  roadmap DI1, XP7a (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One line for each block. A compose card draws by this
 *           |  table, and A2UI that arrives from outside gains the
 *           |  same blocks by their PascalCase names (Stat, Progress,
 *           |  Callout, Checklist ...), through `blockFor`.
 *  How      |  To add a block: a component in a file here, one line
 *           |  below, its type in the contracts' COMPOSE_TYPES and a
 *           |  line in the guide. A test fails for a type with no
 *           |  component and a component with no type.
 * ------------------------------------------------------------------
 */

import { ChartBlock } from './chart';
import {
  Badge,
  Callout,
  Heading,
  IconBlock,
  ImageBlock,
  Kv,
  List,
  Progress,
  Quote,
  Stat,
  TableBlock,
  Text,
  Timeline,
} from './content';
import {
  ButtonBlock,
  Checklist,
  InputBlock,
  SelectBlock,
  SliderBlock,
  TickGrid,
  Toggle,
} from './interactive';
import { Accordion, Card, Divider, Grid, Row, Stack, TabsBlock } from './layout';
import { SketchBlock } from './sketch';
import type { BlockComponent } from './types';

export const BLOCKS: Readonly<Record<string, BlockComponent>> = {
  stack: Stack,
  row: Row,
  grid: Grid,
  card: Card,
  tabs: TabsBlock,
  accordion: Accordion,
  divider: Divider,
  heading: Heading,
  text: Text,
  list: List,
  quote: Quote,
  badge: Badge,
  callout: Callout,
  stat: Stat,
  progress: Progress,
  kv: Kv,
  image: ImageBlock,
  icon: IconBlock,
  chart: ChartBlock,
  timeline: Timeline,
  table: TableBlock,
  sketch: SketchBlock,
  checklist: Checklist,
  tickgrid: TickGrid,
  toggle: Toggle,
  input: InputBlock,
  select: SelectBlock,
  slider: SliderBlock,
  button: ButtonBlock,
};

/** The block a type or an A2UI component name draws, or undefined when it has none. */
export const blockFor = (name: string): BlockComponent | undefined => BLOCKS[name.toLowerCase()];
