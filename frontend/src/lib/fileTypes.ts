import { DiagramFlowHorizontal, File, type LucideIcon } from 'lucide-react';

export interface FileType {
  extension: string;
  editor: string | null;
  icon: LucideIcon;
  hideExtension: boolean;
}

const fileTypes: FileType[] = [
    {
    extension: '.drawio',
    editor: 'drawio',
    icon: DiagramFlowHorizontal,
    hideExtension: true,
    },
];

const defaultFileType: FileType = {
  extension: '',
  editor: null,
  icon: File,
  hideExtension: false,
};

export function getFileType(name: string): FileType {
  return fileTypes.find(type =>
    name.toLowerCase().endsWith(type.extension)
  ) ?? defaultFileType;
}

export function getDisplayName(name: string): string {
  const type = getFileType(name);

  return type.hideExtension
    ? name.slice(0, -type.extension.length)
    : name;
}