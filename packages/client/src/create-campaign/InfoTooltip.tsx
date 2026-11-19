import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

interface Props {
  text: string;
}

export default function InfoTooltip({ text }: Props) {
  return (
    <Tooltip text={text} className="create-info-icon" tabIndex={0} aria-label="More info">
      i
    </Tooltip>
  );
}
