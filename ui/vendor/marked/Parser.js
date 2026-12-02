import { _Renderer } from './Renderer.js';
import { _TextRenderer } from './TextRenderer.js';
import { _defaults } from './defaults.js';
export class _Parser {
    options;
    renderer;
    textRenderer;
    constructor(options){
        this.options = options || _defaults;
        this.options.renderer = this.options.renderer || new _Renderer();
        this.renderer = this.options.renderer;
        this.renderer.options = this.options;
        this.renderer.parser = this;
        this.textRenderer = new _TextRenderer();
        this.textRenderer.parser = this;
    }
    static parse(tokens, options) {
        const parser = new _Parser(options);
        return parser.parse(tokens);
    }
    static parseInline(tokens, options) {
        const parser = new _Parser(options);
        return parser.parseInline(tokens);
    }
    parse(tokens) {
        this.renderer.parser = this;
        let out = '';
        for(let i = 0; i < tokens.length; i++){
            const anyToken = tokens[i];
            const rendererExt = this.options.extensions?.renderers;
            if (rendererExt && Object.hasOwn(rendererExt, anyToken.type) && rendererExt[anyToken.type]) {
                const genericToken = anyToken;
                const ret = rendererExt[genericToken.type].call({
                    parser: this
                }, genericToken);
                if (ret !== false || ![
                    'space',
                    'hr',
                    'heading',
                    'code',
                    'table',
                    'blockquote',
                    'list',
                    'checkbox',
                    'html',
                    'def',
                    'paragraph',
                    'text'
                ].includes(genericToken.type)) {
                    out += ret === false ? '' : ret ?? '';
                    continue;
                }
            }
            const token = anyToken;
            switch(token.type){
                case 'space':
                    {
                        out += this.renderer.space(token);
                        break;
                    }
                case 'hr':
                    {
                        out += this.renderer.hr(token);
                        break;
                    }
                case 'heading':
                    {
                        out += this.renderer.heading(token);
                        break;
                    }
                case 'code':
                    {
                        out += this.renderer.code(token);
                        break;
                    }
                case 'table':
                    {
                        out += this.renderer.table(token);
                        break;
                    }
                case 'blockquote':
                    {
                        out += this.renderer.blockquote(token);
                        break;
                    }
                case 'list':
                    {
                        out += this.renderer.list(token);
                        break;
                    }
                case 'checkbox':
                    {
                        out += this.renderer.checkbox(token);
                        break;
                    }
                case 'html':
                    {
                        out += this.renderer.html(token);
                        break;
                    }
                case 'def':
                    {
                        out += this.renderer.def(token);
                        break;
                    }
                case 'paragraph':
                    {
                        out += this.renderer.paragraph(token);
                        break;
                    }
                case 'text':
                    {
                        out += this.renderer.text(token);
                        break;
                    }
                default:
                    {
                        const errMsg = 'Token with "' + token.type + '" type was not found.';
                        if (this.options.silent) {
                            console.error(errMsg);
                            return '';
                        } else {
                            throw new Error(errMsg);
                        }
                    }
            }
        }
        return out;
    }
    parseInline(tokens, renderer = this.renderer) {
        this.renderer.parser = this;
        let out = '';
        for(let i = 0; i < tokens.length; i++){
            const anyToken = tokens[i];
            const rendererExt = this.options.extensions?.renderers;
            if (rendererExt && Object.hasOwn(rendererExt, anyToken.type) && rendererExt[anyToken.type]) {
                const ret = rendererExt[anyToken.type].call({
                    parser: this
                }, anyToken);
                if (ret !== false || ![
                    'escape',
                    'html',
                    'link',
                    'image',
                    'checkbox',
                    'strong',
                    'em',
                    'codespan',
                    'br',
                    'del',
                    'text'
                ].includes(anyToken.type)) {
                    out += ret === false ? '' : ret ?? '';
                    continue;
                }
            }
            const token = anyToken;
            switch(token.type){
                case 'escape':
                    {
                        out += renderer.text(token);
                        break;
                    }
                case 'html':
                    {
                        out += renderer.html(token);
                        break;
                    }
                case 'link':
                    {
                        out += renderer.link(token);
                        break;
                    }
                case 'image':
                    {
                        out += renderer.image(token);
                        break;
                    }
                case 'checkbox':
                    {
                        out += renderer.checkbox(token);
                        break;
                    }
                case 'strong':
                    {
                        out += renderer.strong(token);
                        break;
                    }
                case 'em':
                    {
                        out += renderer.em(token);
                        break;
                    }
                case 'codespan':
                    {
                        out += renderer.codespan(token);
                        break;
                    }
                case 'br':
                    {
                        out += renderer.br(token);
                        break;
                    }
                case 'del':
                    {
                        out += renderer.del(token);
                        break;
                    }
                case 'text':
                    {
                        out += renderer.text(token);
                        break;
                    }
                default:
                    {
                        const errMsg = 'Token with "' + token.type + '" type was not found.';
                        if (this.options.silent) {
                            console.error(errMsg);
                            return '';
                        } else {
                            throw new Error(errMsg);
                        }
                    }
            }
        }
        return out;
    }
}
