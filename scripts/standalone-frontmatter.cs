// SPDX-License-Identifier: GPL-3.0-only
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using YamlDotNet.Core;
using YamlDotNet.Core.Events;

internal static class Frontmatter
{
    internal static readonly object Remove = new object();
    private static readonly Regex Opening = new Regex(@"\A---[ \t]*\r?\n");
    private static readonly Regex Closing = new Regex(@"^(?:---|\.\.\.)[ \t]*(?:\r?\n|\z)", RegexOptions.Multiline);

    internal sealed class InvalidYaml : Exception
    {
        internal InvalidYaml(string message) : base(message) { }
    }

    private sealed class Pair
    {
        internal int Key, Value, End;
    }

    internal static string Edit(string source, Dictionary<string, object> changes)
    {
        try { return EditDocument(source, changes); }
        catch (YamlException) { throw new InvalidYaml("frontmatter YAML 无效。"); }
    }

    private static string EditDocument(string source, Dictionary<string, object> changes)
    {
        string bom = source.StartsWith("\uFEFF", StringComparison.Ordinal) ? "\uFEFF" : "";
        string text = source.Substring(bom.Length);
        int lf = text.IndexOf('\n');
        string newline = lf > 0 && text[lf - 1] == '\r' ? "\r\n" : "\n";
        Match opening = Opening.Match(text);
        if (!opening.Success && Regex.IsMatch(text, @"\A---[ \t]*\z"))
            throw new InvalidYaml("frontmatter 缺少结束标记 ---。");
        Match closing = opening.Success ? Closing.Match(text, opening.Length) : null;
        if (closing != null && !closing.Success) throw new InvalidYaml("frontmatter 缺少结束标记 ---。");
        string yaml = closing == null ? "" : text.Substring(opening.Length, closing.Index - opening.Length);
        string body = closing == null ? text : text.Substring(closing.Index + closing.Length);

        List<ParsingEvent> events = Parse(yaml);
        Dictionary<AnchorAlias, NodeEvent> aliases = ResolveAliases(events);
        int start = 0;
        SkipComments(events, ref start);
        if (start == events.Count || IsEmpty(events[start]))
        {
            if (start < events.Count) events.RemoveAt(start);
            events.Insert(start, new MappingStart());
            events.Insert(start + 1, new MappingEnd());
        }
        if (!(events[start] is MappingStart)) throw new InvalidYaml("frontmatter 必须是 YAML 属性映射。");
        var fields = new Dictionary<string, Pair>(StringComparer.Ordinal);
        int end = start;
        ReadNode(events, ref end, 0, fields);
        int closingIndex = end - 1;
        SkipComments(events, ref end);
        if (end != events.Count) throw new InvalidYaml("frontmatter 只能包含一个 YAML 映射。");

        var replacements = new Dictionary<int, Tuple<int, ParsingEvent>>();
        var additions = new List<ParsingEvent>();
        foreach (var change in changes)
        {
            Pair pair;
            bool exists = fields.TryGetValue(change.Key, out pair);
            bool remove = change.Value == Remove;
            if (!exists && remove) continue;
            if (exists && !remove && SameValue(events[pair.Value] as Scalar, change.Value)) continue;
            if (exists && !remove && HasAnchor(events[pair.Value]))
                throw new InvalidYaml(change.Key + " 使用 YAML 锚点，请先将其改为独立值。");
            Scalar replacement = remove ? null : NewValue(change.Value);
            if (exists)
            {
                int stop = pair.End;
                // Remove the deleted key's inline comment, but keep comments before the next key.
                if (remove && stop < events.Count && events[stop] is Comment && ((Comment)events[stop]).IsInline) stop++;
                replacements.Add(remove ? pair.Key : pair.Value, Tuple.Create<int, ParsingEvent>(stop, replacement));
            }
            else
            {
                additions.Add(new Scalar(change.Key));
                additions.Add(replacement);
            }
        }
        if (replacements.Count == 0 && additions.Count == 0) return source;

        var updated = new List<ParsingEvent>();
        for (int i = 0; i < events.Count;)
        {
            if (i == closingIndex) updated.AddRange(additions);
            Tuple<int, ParsingEvent> edit;
            if (replacements.TryGetValue(i, out edit))
            {
                if (edit.Item2 != null) updated.Add(edit.Item2);
                i = edit.Item1;
            }
            else updated.Add(events[i++]);
        }
        foreach (var alias in ResolveAliases(updated))
            if (!Object.ReferenceEquals(aliases[alias.Key], alias.Value)) throw BadAlias();

        var writer = new StringWriter();
        var emitter = new Emitter(writer, EmitterSettings.Default.WithBestWidth(Int32.MaxValue).WithNewLine(newline));
        emitter.Emit(new StreamStart());
        emitter.Emit(new DocumentStart());
        foreach (ParsingEvent item in updated) emitter.Emit(item);
        emitter.Emit(new DocumentEnd(true));
        emitter.Emit(new StreamEnd());
        string output = writer.ToString();
        return bom + (opening.Success ? text.Substring(0, opening.Length) : "---" + newline) + output +
            (closing == null ? "---" + newline : closing.Value) + body;
    }

    private static List<ParsingEvent> Parse(string yaml)
    {
        var result = new List<ParsingEvent>();
        var parser = new Parser(new Scanner(new StringReader(yaml), false));
        int documents = 0;
        while (parser.MoveNext())
        {
            ParsingEvent item = parser.Current;
            var document = item as DocumentStart;
            if (document != null)
            {
                if (++documents > 1 || !document.IsImplicit) throw new InvalidYaml("frontmatter 只能包含一个 YAML 映射。");
            }
            else if (!(item is StreamStart || item is StreamEnd || item is DocumentEnd)) result.Add(item);
        }
        return result;
    }

    private static void SkipComments(List<ParsingEvent> events, ref int i)
    {
        while (i < events.Count && events[i] is Comment) i++;
    }

    private static void ReadNode(List<ParsingEvent> events, ref int i, int depth, Dictionary<string, Pair> fields = null)
    {
        if (depth > 100) throw new InvalidYaml("frontmatter YAML 嵌套层级过多。");
        SkipComments(events, ref i);
        if (i == events.Count) throw new InvalidYaml("frontmatter YAML 无效。");
        ParsingEvent node = events[i++];
        bool mapping = node is MappingStart;
        if (!mapping && !(node is SequenceStart))
        {
            if (!(node is Scalar || node is AnchorAlias)) throw new InvalidYaml("frontmatter YAML 无效。");
            return;
        }
        var keys = mapping ? new HashSet<string>(StringComparer.Ordinal) : null;
        while (true)
        {
            SkipComments(events, ref i);
            if (i == events.Count) throw new InvalidYaml("frontmatter YAML 无效。");
            if (mapping ? events[i] is MappingEnd : events[i] is SequenceEnd) { i++; return; }
            int keyIndex = i;
            ReadNode(events, ref i, depth + 1);
            if (!mapping) continue;
            var key = events[keyIndex] as Scalar;
            if (key != null && !keys.Add(key.Value)) throw new InvalidYaml("frontmatter YAML 包含重复键。");
            if (fields != null && key == null) throw new InvalidYaml("frontmatter 顶层属性名必须是标量。");
            SkipComments(events, ref i);
            int valueIndex = i;
            ReadNode(events, ref i, depth + 1);
            if (fields != null) fields.Add(key.Value, new Pair { Key = keyIndex, Value = valueIndex, End = i });
        }
    }

    private static bool IsEmpty(ParsingEvent item)
    {
        var scalar = item as Scalar;
        return scalar != null && scalar.Value.Length == 0 && scalar.Style == ScalarStyle.Plain && scalar.Tag.IsEmpty && scalar.Anchor.IsEmpty;
    }

    private static bool HasAnchor(ParsingEvent item)
    {
        var node = item as NodeEvent;
        return node != null && !node.Anchor.IsEmpty;
    }

    private static InvalidYaml BadAlias()
    {
        return new InvalidYaml("frontmatter 的 YAML 别名无法解析，或修改会影响其引用。");
    }

    private static Dictionary<AnchorAlias, NodeEvent> ResolveAliases(List<ParsingEvent> events)
    {
        var anchors = new Dictionary<AnchorName, NodeEvent>();
        var aliases = new Dictionary<AnchorAlias, NodeEvent>();
        foreach (ParsingEvent item in events)
        {
            if (HasAnchor(item)) { var node = (NodeEvent)item; anchors[node.Anchor] = node; }
            var alias = item as AnchorAlias;
            if (alias == null) continue;
            NodeEvent anchor;
            if (!anchors.TryGetValue(alias.Value, out anchor)) throw BadAlias();
            aliases.Add(alias, anchor);
        }
        return aliases;
    }

    private static bool SameValue(Scalar old, object value)
    {
        if (old == null) return false;
        if (value is bool)
        {
            if (!(old.Tag.IsEmpty ? old.Style == ScalarStyle.Plain : old.Tag.Value == "tag:yaml.org,2002:bool")) return false;
            return old.Value.Equals((bool)value ? "true" : "false", StringComparison.OrdinalIgnoreCase);
        }
        // Only treat known string forms as equal, so plain true, null and numbers get quoted.
        if (!(old.Tag.IsEmpty ? old.Style != ScalarStyle.Plain : old.Tag.Value == "tag:yaml.org,2002:str")) return false;
        return old.Value == (string)value;
    }

    private static Scalar NewValue(object value)
    {
        if (value is bool) return new Scalar((bool)value ? "true" : "false");
        return new Scalar(AnchorName.Empty, TagName.Empty, (string)value, ScalarStyle.DoubleQuoted, false, true);
    }
}
