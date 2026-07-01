package com.aitool.core.rag;

import java.util.*;

/**
 * 文本分块器 — 将长文本拆分为语义单位，用于嵌入索引
 *
 * 策略：
 * - 首选按段落 (\n\n) 分割
 * - 段落过长 (maxChars) 按句子分割
 * - 句子过长按 maxChars 强制切片
 */
public class TextChunker {

    private final int maxChars;
    private final int overlapChars;

    public TextChunker(int maxChars, int overlapChars) {
        this.maxChars = maxChars;
        this.overlapChars = overlapChars;
    }

    public TextChunker() {
        this(1024, 128);
    }

    /**
     * 将文本拆分为 chunk 列表，每个 chunk 包含文本和元数据
     */
    public List<Chunk> chunk(String text, String source) {
        if (text == null || text.isEmpty()) return List.of();

        List<String> paragraphs = splitParagraphs(text);
        List<Chunk> chunks = new ArrayList<>();

        for (int pi = 0; pi < paragraphs.size(); pi++) {
            String p = paragraphs.get(pi);
            if (p.length() <= maxChars) {
                chunks.add(new Chunk(p, source, pi, 0));
            } else {
                List<String> sentences = splitSentences(p);
                for (int si = 0; si < sentences.size(); si++) {
                    String s = sentences.get(si);
                    if (s.length() <= maxChars) {
                        chunks.add(new Chunk(s, source, pi, si));
                    } else {
                        for (int start = 0; start < s.length(); start += (maxChars - overlapChars)) {
                            int end = Math.min(start + maxChars, s.length());
                            chunks.add(new Chunk(s.substring(start, end), source, pi, si));
                            if (end >= s.length()) break;
                        }
                    }
                }
            }
        }
        return chunks;
    }

    private List<String> splitParagraphs(String text) {
        return Arrays.asList(text.split("\\n\\s*\\n"));
    }

    private List<String> splitSentences(String text) {
        return Arrays.asList(text.split("(?<=[.!?。！？])\\s+"));
    }

    public static class Chunk {
        public final String text;
        public final String source;
        public final int paragraphIndex;
        public final int sentenceIndex;

        Chunk(String text, String source, int pi, int si) {
            this.text = text;
            this.source = source;
            this.paragraphIndex = pi;
            this.sentenceIndex = si;
        }
    }
}
