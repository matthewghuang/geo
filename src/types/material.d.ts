import type { DetailedHTMLProps, HTMLAttributes } from "react";
import type { MdFilledButton } from "@material/web/button/filled-button.js";
import type { MdOutlinedButton } from "@material/web/button/outlined-button.js";
import type { MdTextButton } from "@material/web/button/text-button.js";
import type { MdFilterChip } from "@material/web/chips/filter-chip.js";
import type { MdSlider } from "@material/web/slider/slider.js";
import type { MdSwitch } from "@material/web/switch/switch.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import type { MdTabs } from "@material/web/tabs/tabs.js";
import type { MdPrimaryTab } from "@material/web/tabs/primary-tab.js";

type Host<T extends HTMLElement> = DetailedHTMLProps<HTMLAttributes<T>, T>;
type Button<T extends HTMLElement> = Host<T> & {
  disabled?: boolean;
  type?: "button" | "submit" | "reset";
};
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "md-filled-button": Button<MdFilledButton>;
      "md-outlined-button": Button<MdOutlinedButton>;
      "md-text-button": Button<MdTextButton>;
      "md-filter-chip": Host<MdFilterChip> & {
        selected?: boolean;
        disabled?: boolean;
      };
      "md-slider": Host<MdSlider> & {
        value?: number;
        min?: number;
        max?: number;
        step?: number;
        disabled?: boolean;
      };
      "md-switch": Host<MdSwitch> & { selected?: boolean; disabled?: boolean };
      "md-outlined-text-field": Host<MdOutlinedTextField> &
        Partial<
          Pick<
            MdOutlinedTextField,
            | "value"
            | "type"
            | "label"
            | "min"
            | "max"
            | "step"
            | "placeholder"
            | "disabled"
            | "name"
            | "required"
          >
        >;
      "md-tabs": Host<MdTabs> & { activeTabIndex?: number };
      "md-primary-tab": Host<MdPrimaryTab> & { active?: boolean };
    }
  }
}
