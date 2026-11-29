import { createContext, type ReactNode } from "react";

export const WorkbenchContext = createContext<{
  openDetail: (title: string, content: ReactNode) => void;
  openReport: (id: string) => void;
}>({ openDetail: () => {}, openReport: () => {} });
