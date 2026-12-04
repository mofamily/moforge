package com.moforge.core.rag;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * 文本分块器 — 将长文本拆分为语义单位，用于嵌入索引。
 *
 * <p>分块策略（由粗到细）：
 * <ol>
 *   <li>首选按段落（空行 {@code \n\n}）分割；</li>
 *   <li>单段落超过 {@code maxChars} 时按句子（中英文句末标点）分割；</li>
 *   <li>单句仍超长时按 {@code maxChars} 硬切片，相邻切片保留 {@code overlapChars} 重叠以免切断语义。</li>
 * </ol>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class TextChunker {

    /**
     * 单 chunk 目标最大字符数。
     */
    private final int maxChars;
    /**
     * 硬切片时相邻块之间的重叠字符数，缓解语义截断。
     */
    private final int overlapChars;

    /**
     * Text Chunker。
     *
     * @param maxChars     max Chars
     * @param overlapChars overlap Chars
     */
    public TextChunker(int maxChars, int overlapChars) {
        this.maxChars = maxChars;
        this.overlapChars = overlapChars;
    }

    /**
     * 默认构造：1024 字符 / 128 重叠。
     */
    public TextChunker() {
        this(1024, 128);
    }

    /**
     * 将文本拆分为 chunk 列表。
     *
     * @param text   待分块文本（null/空返回空列表）
     * @param source 来源标识（写入 chunk.source，便于回溯）
     * @return chunk 列表（保持原文顺序）
     */
    public List<Chunk> chunk(String text, String source) {
        if (text == null || text.isEmpty()) return List.of();

        List<String> paragraphs = splitParagraphs(text);
        List<Chunk> chunks = new ArrayList<>();

        for (int pi = 0; pi < paragraphs.size(); pi++) {
            String p = paragraphs.get(pi);
            if (p.length() <= this.maxChars) {
                chunks.add(new Chunk(p, source, pi, 0));
            } else {
                List<String> sentences = splitSentences(p);
                for (int si = 0; si < sentences.size(); si++) {
                    String s = sentences.get(si);
                    if (s.length() <= this.maxChars) {
                        chunks.add(new Chunk(s, source, pi, si));
                    } else {
                        // 超长句硬切片：步长 = maxChars - overlapChars，保证相邻块有重叠
                        for (int start = 0; start < s.length(); start += (this.maxChars - this.overlapChars)) {
                            int end = Math.min(start + this.maxChars, s.length());
                            chunks.add(new Chunk(s.substring(start, end), source, pi, si));
                            if (end >= s.length()) break;
                        }
                    }
                }
            }
        }
        return chunks;
    }

    /**
     * 按空行切分为段落。
     */
    private List<String> splitParagraphs(String text) {
        return Arrays.asList(text.split("\\n\\s*\\n"));
    }

    /**
     * 按中英文句末标点（.!?。！？）后空白切分为句子。
     */
    private List<String> splitSentences(String text) {
        return Arrays.asList(text.split("(?<=[.!?。！？])\\s+"));
    }

    /**
     * 一个文本分块及其位置元数据。
     */
    public static class Chunk {
        /**
         * 分块文本。
         */
        public final String text;
        /**
         * 来源标识（通常形如 turn_3）。
         */
        public final String source;
        /**
         * 所在段落序号。
         */
        public final int paragraphIndex;
        /**
         * 所在句子序号（硬切片时同一句共享）。
         */
        public final int sentenceIndex;

        /**
         * Chunk。
         *
         * @param text   text
         * @param source source
         * @param pi     pi
         * @param si     si
         * @return 执行结果
         */
        Chunk(String text, String source, int pi, int si) {
            this.text = text;
            this.source = source;
            this.paragraphIndex = pi;
            this.sentenceIndex = si;
        }
    }
}
