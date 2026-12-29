<script setup lang="ts">
import type {
  ColDef,
  GetRowIdParams,
  GridOptions,
  ICellRendererParams,
  SelectionChangedEvent,
  ValueGetterParams,
} from 'ag-grid-community';
import { AgGridVue } from 'ag-grid-vue3';
import dayjs from 'dayjs';
import { defu } from 'defu';
import GridArticleActions from '~/components/grid/ArticleActions.vue';
import ConfirmModal from '~/components/modal/Confirm.vue';
import toastFactory from '~/composables/toast';
import { websiteName } from '~/config';
import { sharedGridOptions } from '~/config/shared-grid-options';

useHead({
  title: `云端文章 | ${websiteName}`,
});

// 服务端 /library/list 返回的 meta 是「文章存档」App 上传的 meta.json 原样内容
interface LibraryRow {
  id: string;
  title: string;
  author: string;
  date: string;
  source: string;
  images: number;
  imagesSaved: number;
  syncedAt?: number; // Swift 默认日期编码：距 2001-01-01 的秒数
  contentDownload: boolean; // 让「预览」按钮可用
}

const SWIFT_EPOCH = 978307200;
const toast = toastFactory();
const modal = useModal();
const rows = ref<LibraryRow[]>([]);
const loading = ref(false);
const deleting = ref(false);
const selected = ref<LibraryRow[]>([]);

const columnDefs: ColDef[] = [
  { headerName: '标题', field: 'title', filter: 'agTextColumnFilter', flex: 3, minWidth: 240, tooltipField: 'title' },
  { headerName: '作者', field: 'author', filter: 'agTextColumnFilter', minWidth: 120 },
  { headerName: '发布日期', field: 'date', minWidth: 120, cellClass: 'flex justify-center items-center font-mono' },
  {
    headerName: '图片',
    valueGetter: (p: ValueGetterParams<LibraryRow>) => `${p.data?.imagesSaved}/${p.data?.images}`,
    cellClassRules: { 'text-orange-500': p => p.data?.imagesSaved < p.data?.images },
    minWidth: 90,
    cellClass: 'flex justify-center items-center font-mono',
  },
  {
    headerName: '同步时间',
    valueGetter: (p: ValueGetterParams<LibraryRow>) =>
      p.data?.syncedAt ? dayjs.unix(p.data.syncedAt + SWIFT_EPOCH).format('YYYY-MM-DD HH:mm') : '',
    minWidth: 160,
    sort: 'desc',
    cellClass: 'flex justify-center items-center font-mono',
  },
  {
    headerName: 'Markdown',
    field: 'id',
    sortable: false,
    filter: false,
    minWidth: 110,
    cellClass: 'flex justify-center items-center',
    cellRenderer: (p: ICellRendererParams<LibraryRow>) => {
      const a = document.createElement('a');
      a.href = `/library/${p.value}/article.md`;
      a.target = '_blank';
      a.className = 'text-blue-500 hover:underline';
      a.textContent = '查看';
      return a;
    },
  },
  {
    headerName: '操作',
    field: 'source',
    sortable: false,
    filter: false,
    cellRenderer: GridArticleActions,
    cellRendererParams: {
      onPreview: (p: ICellRendererParams<LibraryRow>) => window.open(`/library/${p.data!.id}/index.html`, '_blank'),
      onGotoLink: (p: ICellRendererParams<LibraryRow>) => window.open(p.value, '_blank', 'noopener'),
    },
    width: 110,
    pinned: 'right',
    cellClass: 'flex justify-center items-center',
  },
];

// 注意，`defu`函数最左边的参数优先级最高
const gridOptions: GridOptions = defu(
  {
    columnDefs,
    getRowId: (params: GetRowIdParams) => params.data.id,
  },
  sharedGridOptions
);

// 网站在 Cloudflare Access 后面：登录过期时请求会被跳转到登录页（跨域），用 manual 识别出来而不是报一个看不懂的网络错误
async function libraryFetch(url: string, init?: RequestInit) {
  const res = await fetch(url, { ...init, redirect: 'manual' });
  if (res.type === 'opaqueredirect') throw new Error('登录已过期，请刷新页面重新登录');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

async function refresh() {
  loading.value = true;
  try {
    const list: { id: string; meta: Omit<LibraryRow, 'id' | 'contentDownload'> }[] = await libraryFetch(
      '/library/list'
    ).then(res => res.json());
    rows.value = list.map(({ id, meta }) => ({ ...meta, id, contentDownload: true }));
  } catch (e) {
    toast.error('加载云端文章失败', (e as Error).message);
  } finally {
    loading.value = false;
  }
}

function onSelectionChanged(event: SelectionChangedEvent) {
  selected.value = event.api.getSelectedRows();
}

function deleteSelected() {
  const ids = selected.value.map(row => row.id);
  modal.open(ConfirmModal, {
    title: `确定要删除所选的 ${ids.length} 篇云端文章吗？`,
    description: '会从服务器删除；已同步到手机上的那份，手机下次下拉刷新时也会删除。',
    async onConfirm() {
      deleting.value = true;
      try {
        await Promise.all(ids.map(id => libraryFetch(`/library/${id}`, { method: 'DELETE' })));
      } catch (e) {
        toast.error('删除失败', (e as Error).message);
      } finally {
        deleting.value = false;
        await refresh();
      }
    },
  });
}

onMounted(refresh);
</script>

<template>
  <div class="h-full">
    <Teleport defer to="#title">
      <h1 class="text-[28px] leading-[34px] text-slate-12 dark:text-slate-50 font-bold">云端文章</h1>
    </Teleport>

    <div class="flex flex-col h-full divide-y divide-gray-200">
      <header class="flex items-center gap-3 px-3 py-3">
        <UButton icon="i-lucide:refresh-cw" color="blue" :loading="loading" @click="refresh">刷新</UButton>
        <UButton
          color="rose"
          icon="i-lucide:trash-2"
          class="disabled:opacity-35"
          :loading="deleting"
          :disabled="selected.length === 0"
          @click="deleteSelected"
          >删除</UButton
        >
        <span class="flex-1 text-right text-sm text-slate-500">
          共 {{ rows.length }} 篇 · 由 iPhone 上的「文章存档」App 同步上传
        </span>
      </header>

      <ag-grid-vue
        style="width: 100%; height: 100%"
        :rowData="rows"
        :loading="loading"
        :gridOptions="gridOptions"
        @selection-changed="onSelectionChanged"
      ></ag-grid-vue>
    </div>
  </div>
</template>
